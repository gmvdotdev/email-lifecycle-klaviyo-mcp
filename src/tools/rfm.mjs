import { z } from 'zod/v4';
import { DomainError } from '../lib/common.mjs';
import { parseSafeCsv } from '../lib/csv.mjs';
import { formatPercent, integer, parseMoneyToCents, shareBps } from '../lib/money.mjs';

const triggers = {
  Champions: 'Enter VIP early access after a repeat Placed Order.',
  Loyal: 'Trigger replenishment from the last Fulfilled Order.',
  'Potential Loyalists': 'Start second-order education after Placed Order.',
  'At Risk': 'Start a win-back reminder at the risk window. Exit on Placed Order.',
  'Cant Lose Them': 'Trigger a VIP win-back with a personal check-in and exclude recent buyers.',
  Hibernating: 'Send a preference refresh at the inactive window.',
  Lost: 'Enter sunset review and suppress unengaged profiles.',
};

function day(value, record) {
  if (/^\d{4}-\d\d-\d\d$/.test(value)) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value) return ms / 86400000;
  }
  throw new DomainError('INVALID_DATE', 'Use a real YYYY-MM-DD calendar date.', record);
}

// Hazen percentile of each tie group, sorted from worst to best.
function quintiles(customers, field, score) {
  customers.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0));
  for (let i = 0; i < customers.length;) {
    let end = i + 1;
    while (end < customers.length && customers[end][field] === customers[i][field]) end++;
    const rank = 1 + Math.floor((5 * (i + end)) / (2 * customers.length));
    while (i < end) customers[i++][score] = rank;
  }
}

function segment({ r, f, m, orders, recency }, windows) {
  if (recency >= windows.lostDays) return 'Lost';
  if (recency >= windows.atRiskDays && (f >= 4 || m >= 4)) return 'Cant Lose Them';
  if (recency >= windows.inactiveDays) return 'Hibernating';
  if (recency >= windows.atRiskDays) return 'At Risk';
  if (orders > 1 && r >= 4 && f >= 4 && m >= 4) return 'Champions';
  return orders > 1 && f >= 3 ? 'Loyal' : 'Potential Loyalists';
}

function run({ csvText, asOfDate, atRiskDays, inactiveDays, lostDays }) {
  if (!(atRiskDays < inactiveDays && inactiveDays < lostDays)) {
    throw new DomainError('INVALID_WINDOWS', 'Require atRiskDays < inactiveDays < lostDays.');
  }
  const windows = { atRiskDays, inactiveDays, lostDays };
  const { rows, headers } = parseSafeCsv(csvText);
  if (!['customer_id', 'order_date', 'order_total'].every((key) => headers.includes(key))) {
    throw new DomainError('MISSING_HEADER', 'Require customer_id, order_date and order_total.', 1);
  }
  const byId = new Map();
  let revenue = 0n;
  let latest = -Infinity;
  const cutoff = asOfDate === undefined ? null : day(asOfDate);
  rows.forEach((row, index) => {
    const record = index + 2;
    const id = row.customer_id.trim();
    if (!id) throw new DomainError('MISSING_ID', 'Missing anonymous customer ID.', record);
    const date = day(row.order_date.trim(), record);
    if (cutoff !== null && date > cutoff)
      throw new DomainError('FUTURE_ORDER', 'Order after asOfDate.', record);
    const amount = parseMoneyToCents(row.order_total, record);
    const customer = byId.get(id) ?? { last: date, orders: 0, spend: 0n };
    customer.orders++;
    customer.spend += amount;
    customer.last = Math.max(date, customer.last);
    byId.set(id, customer);
    latest = Math.max(latest, date);
    revenue += amount;
  });
  const customers = [...byId.values()];
  quintiles(customers, 'last', 'r');
  quintiles(customers, 'orders', 'f');
  quintiles(customers, 'spend', 'm');
  const groups = new Map(
    Object.keys(triggers).map((name) => [name, { count: 0, cents: 0n, scores: new Map() }]),
  );
  for (const c of customers) {
    c.recency = (cutoff ?? latest) - c.last;
    const group = groups.get(segment(c, windows));
    const score = `${c.r}${c.f}${c.m}`;
    group.scores.set(score, (group.scores.get(score) ?? 0) + 1);
    group.count++;
    group.cents += c.spend;
  }
  const segments = [...groups].map(([name, group]) => ({
    name,
    customerCount: group.count,
    revenueCents: integer(group.cents),
    revenueShareBps: shareBps(group.cents, revenue),
    revenueSharePct: formatPercent(shareBps(group.cents, revenue)),
    rfmCounts: Object.fromEntries(group.scores),
    flowTrigger: triggers[name],
  }));
  return {
    asOfDate: asOfDate ?? new Date(latest * 86400000).toISOString().slice(0, 10),
    churnWindows: windows,
    customerCount: customers.length,
    orderCount: rows.length,
    revenueCents: integer(revenue),
    segments,
  };
}

const days = z.number().int().min(1).max(36500);
export const rfm = {
  name: 'segment_rfm_churn_cohorts',
  title: 'Segment anonymous RFM churn cohorts',
  description:
    'Compute tied quintiles, churn windows, revenue shares and Klaviyo triggers from anonymous order CSV. Returns aggregate counts only.',
  schema: z.strictObject({
    csvText: z
      .string()
      .describe('CSV with customer_id, order_date, order_total and optional channel. Use opaque IDs.'),
    asOfDate: z.string().optional().describe('YYYY-MM-DD, defaults to latest order date.'),
    atRiskDays: days.default(60),
    inactiveDays: days.default(90),
    lostDays: days.default(180),
  }),
  run,
};
