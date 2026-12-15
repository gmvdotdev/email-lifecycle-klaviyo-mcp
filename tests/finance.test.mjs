import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/lib/common.mjs';
import { parseSafeCsv, MAX_CSV_BYTES } from '../src/lib/csv.mjs';
import { integer, parseMoneyToCents, roundDiv, shareBps } from '../src/lib/money.mjs';
import { rfm } from '../src/tools/rfm.mjs';
import { flows, flowNames } from '../src/tools/flows.mjs';

const header = 'customer_id,order_date,order_total';
const cohorts = (rows, options = {}) => execute(rfm, { csvText: header + '\n' + rows, ...options });
const flow = {
  name: 'welcome_series',
  monthlyTriggers: 1000,
  openRateBps: 5000,
  clickRateBps: 2000,
  conversionRateBps: 1000,
  aovCents: 4999,
  grossMarginBps: 6000,
  discountBps: 1000,
  sendCostCents: 1,
};
const model = (overrides, extra = {}) =>
  execute(flows, {
    monthlyGmvCents: 1000000,
    flows: [{ ...flow, ...overrides }],
    ...extra,
  });

test('decimal money avoids float multiplication and holds large cent values', () => {
  assert.equal(parseMoneyToCents('0.29') + parseMoneyToCents('0.01'), 30n);
  assert.equal(parseMoneyToCents('90071992547409.93'), 9007199254740993n);
  assert.throws(() => integer(9007199254740993n), { code: 'INTEGER_OVERFLOW' });
});
test('invalid amounts never become zero', () => {
  for (const value of [NaN, Infinity, -Infinity, -1, '-0.01', '1e3', '1.003', '', null, [], 'NaN']) {
    assert.throws(() => parseMoneyToCents(value), { code: 'INVALID_MONEY' });
  }
});
test('signed half cents round away from zero and undefined shares stay null', () => {
  assert.equal(roundDiv(-5n, 2n), -3n);
  assert.equal(roundDiv(5n, 2n), 3n);
  assert.equal(shareBps(2n, 3n), 6667);
  assert.equal(shareBps(0n, 0n), null);
  assert.throws(() => roundDiv(1n, 0n));
});
test('RFC 4180 handles BOM, quoted CRLF, commas, escaped quotes and trailing cells', () => {
  const { rows } = parseSafeCsv('\uFEFFa,B,c\r\n"1,2","a""b\r\nc",\r\n');
  assert.equal(Object.getPrototypeOf(rows[0]), null);
  assert.deepEqual({ ...rows[0] }, { a: '1,2', b: 'a"b\r\nc', c: '' });
});
test('unsafe headers fail on record 1 even when data records are malformed', () => {
  for (const key of ['__proto__', 'CONSTRUCTOR', ' prototype ']) {
    assert.throws(() => parseSafeCsv(`x,"${key}"\n"unterminated`), { code: 'UNSAFE_HEADER', record: 1 });
  }
  assert.equal({}.polluted, undefined);
});
test('ambiguous headers, width mismatch and malformed quoting fail closed', () => {
  for (const csv of ['a,A\n1,2', ',b\n1,2', 'a,b\n1', 'a\nx"y', 'a\n"x"z', 'a\n"x']) {
    assert.throws(() => parseSafeCsv(csv));
  }
});
test('exact byte limit counts UTF-8 including header', () => {
  const csv = 'a\n' + 'é'.repeat((MAX_CSV_BYTES - 2) / 2);
  assert.equal(parseSafeCsv(csv).rows.length, 1);
  assert.throws(() => parseSafeCsv(csv + 'x'), { code: 'PAYLOAD_TOO_LARGE' });
});
test('10,000 rows accepted, final unterminated 10,001st row rejected', () => {
  const csv = 'x\n' + '1\n'.repeat(10000);
  assert.equal(parseSafeCsv(csv).rows.length, 10000);
  assert.throws(() => parseSafeCsv(csv + '2'), { code: 'ROW_LIMIT', record: 10002 });
});
test('logical CSV record numbers survive multiline customer IDs without exposing data', () => {
  const response = cohorts('"private\nidentifier",2024-02-29,0.29\nsecret,2024-02-29,-23');
  assert.equal(response.isError, true);
  assert.equal(response.structuredContent.error.record, 3);
  assert.doesNotMatch(JSON.stringify(response), /private|secret|-23/);
});
test('ties are mid-ranked, anonymous, order independent and safe for arbitrary IDs', () => {
  const lines = ['__proto__,2024-02-29,0.29', 'secret@example.org,2024-02-29,0.29'];
  const output = cohorts(lines.join('\n')).structuredContent;
  assert.deepEqual(output, cohorts(lines.reverse().join('\n')).structuredContent);
  assert.equal(output.revenueCents, 58);
  assert.deepEqual(output.segments[2].rfmCounts, { 333: 2 });
  assert.equal(output.segments[2].revenueShareBps, 10000);
  assert.doesNotMatch(JSON.stringify(output), /__proto__|example.org/);
});
test('five distinct customers get all quintiles in ascending order', () => {
  const rows = [1, 2, 3, 4, 5].map((i) => `c${i},2025-01-0${i},1.01\n`.repeat(i)).join('');
  const out = cohorts(rows).structuredContent;
  assert.deepEqual(Object.assign({}, ...out.segments.map((s) => s.rfmCounts)), {
    111: 1,
    222: 1,
    333: 1,
    444: 1,
    555: 1,
  });
  assert.equal(out.segments[0].revenueCents, 909);
  assert.equal(out.segments[0].revenueShareBps, 6000);
  assert.equal(out.segments[1].customerCount, 1);
  assert.ok(out.segments.every((s) => s.flowTrigger.length > 10));
});
test('churn windows inclusive at 60, 90 and 180 days', () => {
  for (const [days, name] of [
    [59, 'Potential Loyalists'],
    [60, 'At Risk'],
    [90, 'Hibernating'],
    [180, 'Lost'],
  ]) {
    const asOfDate = new Date(Date.UTC(2025, 0, 1 + days)).toISOString().slice(0, 10);
    const group = cohorts('x,2025-01-01,0', { asOfDate }).structuredContent.segments.find(
      (s) => s.customerCount,
    );
    assert.equal(group.name, name);
    assert.equal(group.revenueShareBps, null);
  }
});
test('lapsed high value buyer gets VIP intervention', () => {
  const out = cohorts('x,2025-01-01,999\ny,2025-04-05,1').structuredContent;
  assert.equal(out.segments[4].name, 'Cant Lose Them');
  assert.equal(out.segments[4].customerCount, 1);
});
test('future orders, impossible dates, missing keys and unordered thresholds are errors', () => {
  for (const res of [
    cohorts('x,2025-02-29,1'),
    cohorts('x,2025-04-01,1', { asOfDate: '2025-03-01' }),
    cohorts(',2025-01-01,2'),
    cohorts('x,2025-01-01,2', { lostDays: 90 }),
    execute(rfm, { csvText: 'x\n1' }),
  ]) {
    assert.equal(res.isError, true);
  }
});
test('funnel, fixed COGS, discount, send cost and annualized cents reconcile', () => {
  const out = model().structuredContent;
  assert.deepEqual(out.totals, {
    monthlyRevenueCents: 44991,
    annualRevenueCents: 539892,
    monthlyContributionProfitCents: 23995,
    annualContributionProfitCents: 287940,
    monthlySendCostCents: 1000,
    gmvShareBps: 450,
    gmvSharePct: '4.50%',
    roiBps: 239950,
  });
  assert.equal(out.highestRoiLever.metric, 'conversionRateBps');
  assert.equal(out.highestRoiLever.monthlyProfitLiftCents, 2500);
});
test('fractional expected orders and incrementality are retained until final cent', () => {
  const total = model({ monthlyTriggers: 1, incrementalityBps: 5000 }).structuredContent.totals;
  assert.equal(total.monthlyRevenueCents, 22);
  assert.equal(total.monthlyContributionProfitCents, 11);
});
test('all six flows and multiple sends aggregate independently', () => {
  const out = model(
    {},
    { flows: flowNames.map((name) => ({ ...flow, name, sendsPerTrigger: 3 })) },
  ).structuredContent;
  assert.equal(out.flows.length, 6);
  assert.equal(out.totals.monthlySendCostCents, 18000);
  assert.equal(out.totals.monthlyRevenueCents, 269946);
  assert.equal(out.highestRoiLever.flow, 'welcome_series');
});
test('session-based triggers use exact half-up counts', () => {
  const out = model(
    { monthlyTriggers: undefined, triggerRateBps: 5000 },
    { monthlySessions: 101 },
  ).structuredContent;
  assert.equal(out.flows[0].monthlyTriggers, 51);
});
test('lever comparison uses improvement per spend and handles free sends', () => {
  const other = { ...flow, name: 'abandoned_cart', monthlyTriggers: 100, sendCostCents: 0 };
  const out = model({}, { flows: [flow, other] }).structuredContent;
  assert.equal(out.highestRoiLever.flow, other.name);
  assert.equal(out.highestRoiLever.liftPerSendSpendBps, null);
});
test('discount above gross margin yields a loss and no growth lever', () => {
  const out = model({ discountBps: 7000 }).structuredContent;
  assert.equal(out.totals.monthlyContributionProfitCents, -5999);
  assert.equal(out.highestRoiLever, null);
});
test('invalid rates, ambiguous trigger inputs, duplicate flows and overflow produce dual errors', () => {
  for (const response of [
    model({ openRateBps: 10001 }),
    model({ sendCostCents: -1 }),
    model({ aovCents: 1.2 }),
    model({ monthlyTriggers: undefined }),
    model({ triggerRateBps: 0 }),
    model({}, { flows: [flow, flow] }),
    model({ monthlyTriggers: 1e9, aovCents: 1e9 }),
  ]) {
    assert.equal(response.isError, true);
    assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
  }
});
