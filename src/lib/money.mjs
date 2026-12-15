import { DomainError } from './common.mjs';

export const BPS = 10_000n;

// CSV amounts are decimal major units. Reject sub-cent precision, signs and exponents.
export function parseMoneyToCents(amount, record) {
  if (
    typeof amount !== 'string' &&
    (typeof amount !== 'number' || !Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER / 100)
  ) {
    throw new DomainError('INVALID_MONEY', 'Use decimal text for large values.', record);
  }
  const match = /^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(amount).trim());
  if (!match) {
    throw new DomainError(
      'INVALID_MONEY',
      'Expected a non-negative amount with up to two decimals.',
      record,
    );
  }
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

export function roundDiv(value, divisor) {
  if (divisor <= 0n) throw new DomainError('INVALID_DIVISOR', 'A positive denominator is required.');
  if (value < 0n) return -roundDiv(-value, divisor);
  return (value + divisor / 2n) / divisor;
}

export function integer(value) {
  if (value > Number.MAX_SAFE_INTEGER || value < Number.MIN_SAFE_INTEGER) {
    throw new DomainError('INTEGER_OVERFLOW', 'Result exceeds the safe JSON integer range.');
  }
  return Number(value);
}

export function shareBps(part, total) {
  return total === 0n ? null : integer(roundDiv(part * BPS, total));
}

export function formatPercent(bps) {
  if (bps === null) return null;
  const value = BigInt(bps);
  return String(value / 100n) + '.' + String(value % 100n).padStart(2, '0') + '%';
}
