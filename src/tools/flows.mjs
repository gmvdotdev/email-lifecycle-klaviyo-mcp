import { z } from 'zod/v4';
import { DomainError } from '../lib/common.mjs';
import { BPS, formatPercent, integer, roundDiv, shareBps } from '../lib/money.mjs';

export const flowNames = [
  'welcome_series',
  'abandoned_cart',
  'browse_abandonment',
  'post_purchase',
  'vip_winback',
  'sunset_unengaged',
];
const bps = z.number().int().min(0).max(10000);
const count = z.number().int().min(0).max(1_000_000_000);
const flow = z.strictObject({
  name: z.enum(flowNames),
  monthlyTriggers: count.optional(),
  triggerRateBps: bps
    .optional()
    .describe('Fraction of monthly sessions. Use instead of monthlyTriggers.'),
  openRateBps: bps,
  clickRateBps: bps,
  conversionRateBps: bps,
  incrementalityBps: bps.default(10000).describe('Share of conversions attributable to the flow.'),
  aovCents: count.positive(),
  grossMarginBps: bps,
  discountBps: bps.default(0),
  sendCostCents: count.describe('Combined ESP and SMS cost per send.'),
  sendsPerTrigger: count.min(1).max(100).default(1),
});

function estimate(f, triggers) {
  // Keep fractional expected orders through the entire funnel. COGS stays at list-price basis.
  const value =
    triggers *
    BigInt(f.aovCents) *
    BigInt(f.openRateBps) *
    BigInt(f.clickRateBps) *
    BigInt(f.conversionRateBps) *
    BigInt(f.incrementalityBps);
  const revenue = roundDiv(value * (BPS - BigInt(f.discountBps)), BPS ** 5n);
  const cost = triggers * BigInt(f.sendsPerTrigger) * BigInt(f.sendCostCents);
  const profit = roundDiv(value * BigInt(f.grossMarginBps - f.discountBps), BPS ** 5n) - cost;
  return { revenue, profit, cost };
}

function report({ revenue, profit, cost }, gmv) {
  const gmvShareBps = shareBps(revenue, gmv);
  return {
    monthlyRevenueCents: integer(revenue),
    annualRevenueCents: integer(revenue * 12n),
    monthlyContributionProfitCents: integer(profit),
    annualContributionProfitCents: integer(profit * 12n),
    monthlySendCostCents: integer(cost),
    gmvShareBps,
    gmvSharePct: formatPercent(gmvShareBps),
    roiBps: shareBps(profit, cost),
  };
}

function run({ monthlySessions, monthlyGmvCents, flows }) {
  if (new Set(flows.map((f) => f.name)).size !== flows.length) {
    throw new DomainError('DUPLICATE_FLOW', 'Include each flow at most once.');
  }
  const gmv = BigInt(monthlyGmvCents);
  const total = { revenue: 0n, profit: 0n, cost: 0n };
  let best = null;
  const breakdown = flows.map((f) => {
    if (
      (f.monthlyTriggers === undefined) === (f.triggerRateBps === undefined) ||
      (f.triggerRateBps !== undefined && monthlySessions === undefined)
    ) {
      throw new DomainError(
        'INVALID_TRIGGERS',
        'Supply monthlyTriggers or triggerRateBps with monthlySessions.',
      );
    }
    const triggers =
      f.monthlyTriggers === undefined
        ? roundDiv(BigInt(monthlySessions) * BigInt(f.triggerRateBps), BPS)
        : BigInt(f.monthlyTriggers);
    const base = estimate(f, triggers);
    for (const key of Object.keys(total)) total[key] += base[key];
    for (const metric of ['openRateBps', 'clickRateBps', 'conversionRateBps']) {
      const increaseBps = Math.min(100, 10000 - f[metric]);
      const next = estimate({ ...f, [metric]: f[metric] + increaseBps }, triggers);
      const lift = next.profit - base.profit;
      // Compare unrounded lift / send spend. A positive zero-spend lift takes priority.
      if (lift <= 0n) continue;
      if (
        !best ||
        lift * best.cost > best.lift * base.cost ||
        (base.cost === 0n && best.cost === 0n && lift > best.lift)
      ) {
        best = { flow: f.name, metric, increaseBps, lift, cost: base.cost };
      }
    }
    return { name: f.name, monthlyTriggers: integer(triggers), ...report(base, gmv) };
  });
  return {
    flows: breakdown,
    totals: report(total, gmv),
    highestRoiLever: best && {
      flow: best.flow,
      metric: best.metric,
      increaseBps: best.increaseBps,
      monthlyProfitLiftCents: integer(best.lift),
      liftPerSendSpendBps: shareBps(best.lift, best.cost),
    },
  };
}

export const flows = {
  name: 'model_lifecycle_flow_revenue',
  title: 'Model incremental lifecycle flow profit',
  description:
    'Estimate monthly and annual contribution in integer cents. Rates in bps are sequential opens, clicks per open and conversions per click. Compare a 100 bps lift per stage.',
  schema: z.strictObject({
    monthlySessions: count.optional().describe('Needed for session-based triggers.'),
    monthlyGmvCents: z
      .number()
      .int()
      .positive()
      .describe('Total store GMV denominator in integer cents.'),
    flows: z
      .array(flow)
      .min(1)
      .max(6)
      .describe('Unique lifecycle flows with non-overlapping incremental orders.'),
  }),
  run,
};
