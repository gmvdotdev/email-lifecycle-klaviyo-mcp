import { createPublicKey } from 'node:crypto';
import { z } from 'zod/v4';
import { DomainError } from '../lib/common.mjs';
import { integer, roundDiv } from '../lib/money.mjs';

function txt(record) {
  return record.trim().replace(/^"|"$/g, '').replace(/"\s*"/g, '');
}

const ipv4 = z.ipv4();
const ipv6 = z.ipv6();

function validTerm(term) {
  const raw = term.replace(/^[+?~-]/, '');
  if (/^ip[46]:/.test(raw)) {
    const v4 = raw.startsWith('ip4:');
    const [address, prefix, ...extra] = raw.slice(4).split('/');
    return (
      !extra.length &&
      (v4 ? ipv4 : ipv6).safeParse(address).success &&
      (prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= (v4 ? 32 : 128)))
    );
  }
  return (
    /^(?:all|(?:a|mx|ptr)(?::[^/]+)?(?:\/.+)?|(?:include|exists):.+)$/.test(raw) ||
    /^(?:redirect|exp)=.+$/.test(term)
  );
}

function spfReport(record) {
  const [version, ...terms] = txt(record).toLowerCase().split(/\s+/);
  const issues = [];
  if (version !== 'v=spf1') issues.push('Expected v=spf1 first.');
  const lookups = terms.filter((t) =>
    /^[+?~-]?(?:(?:include|exists):|(?:a|mx|ptr)(?:[:/]|$)|redirect=)/.test(t),
  ).length;
  if (lookups > 10) issues.push('More than 10 direct DNS lookups.');
  const all = terms.filter((t) => /^[+?~-]?all$/.test(t));
  if (all.some((t) => t === 'all' || t === '+all'))
    issues.push('Dangerous +all authorizes every sender.');
  if (all.length !== 1 || !/^[~-]all$/.test(terms.at(-1)))
    issues.push('End with exactly one ~all or -all.');
  if (!terms.every(validTerm)) {
    issues.push('Check SPF mechanism names and arguments.');
  }
  return {
    pass: !issues.length,
    directLookups: lookups,
    exceedsLimit: lookups > 10,
    all: all[0] ?? null,
    issues,
  };
}

function tags(record, issues) {
  const values = new Map();
  for (const term of txt(record).split(';')) {
    if (!term.trim()) continue;
    const i = term.indexOf('=');
    const key = term.slice(0, i).trim().toLowerCase();
    if (i < 1 || values.has(key)) issues.push('Malformed or duplicate TXT tag.');
    else values.set(key, term.slice(i + 1).trim());
  }
  return values;
}

function dkimReport(record) {
  const issues = [];
  const fields = tags(record, issues);
  if (fields.has('v') && (fields.get('v') !== 'DKIM1' || fields.keys().next().value !== 'v')) {
    issues.push('When supplied, v=DKIM1 must be first.');
  }
  const keyType = fields.get('k') ?? 'rsa';
  const value = fields.get('p')?.replace(/\s/g, '') ?? '';
  const bytes = Buffer.from(value, 'base64');
  let keyBits = null;
  if (
    !value ||
    (value.includes('=') && value.length % 4 !== 0) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value) ||
    bytes.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '')
  ) {
    issues.push('Supply a non-empty base64 p= public key.');
  } else if (keyType === 'ed25519' && bytes.length === 32) {
    keyBits = 256;
  } else if (keyType === 'rsa') {
    for (const type of ['spki', 'pkcs1']) {
      try {
        const key = createPublicKey({ key: bytes, format: 'der', type });
        if (key.asymmetricKeyType === 'rsa') keyBits = key.asymmetricKeyDetails.modulusLength;
        if (keyBits) break;
      } catch {
        // Try the other public key encoding.
      }
    }
    if (!keyBits) issues.push('Malformed RSA public key.');
    else if (keyBits < 1024) issues.push('RSA key below 1024 bits.');
  } else issues.push('Expected RSA or a 32-byte Ed25519 key.');
  return {
    pass: !issues.length,
    keyType,
    keyBits,
    lengthHint: keyType === 'rsa' ? 'Prefer 2048-bit RSA.' : 'Use 256-bit Ed25519.',
    issues,
  };
}

function dmarcReport(record) {
  const issues = [];
  const fields = tags(record, issues);
  if (fields.keys().next().value !== 'v' || fields.get('v') !== 'DMARC1')
    issues.push('Start with v=DMARC1.');
  const policy = fields.get('p') ?? null;
  if (!['none', 'quarantine', 'reject'].includes(policy))
    issues.push('Set p=none, quarantine or reject.');
  const reporting = (fields.get('rua') ?? '')
    .split(',')
    .every((uri) => /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(uri.trim()));
  if (!reporting) issues.push('Add a valid rua=mailto: aggregate report destination.');
  return { pass: !issues.length, policy, reporting, issues };
}

function run({ spf, dkim, dmarc, days, startDaily, targetDaily, spamRateBps, bounceRateBps }) {
  if (startDaily > targetDaily) throw new DomainError('INVALID_RAMP', 'startDaily exceeds targetDaily.');
  const dns = { spf: spfReport(spf), dkim: dkimReport(dkim), dmarc: dmarcReport(dmarc) };
  const schedule = Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    volume:
      startDaily +
      integer(roundDiv(BigInt(targetDaily - startDaily) * BigInt(i) ** 2n, BigInt(days - 1) ** 2n)),
  }));
  const guardrails = {
    spamBelowBps: 30,
    bounceBelowBps: 200,
    spamOk: spamRateBps === undefined ? null : spamRateBps < 30,
    bounceOk: bounceRateBps === undefined ? null : bounceRateBps < 200,
  };
  const pauseRamp =
    !Object.values(dns).every((r) => r.pass) ||
    guardrails.spamOk === false ||
    guardrails.bounceOk === false;
  return { dns, schedule, guardrails, pauseRamp };
}

const record = z.string().max(8192);
const volume = z.number().int().min(1).max(1_000_000_000);
const rate = z.number().int().min(0).max(10000).optional();
export const warmup = {
  name: 'audit_email_deliverability_warmup',
  title: 'Lint DNS records and plan warmup',
  description:
    'Check supplied SPF, DKIM and DMARC TXT strings locally. Count direct lookups only. Model a 14 or 28 day ramp with strict spam and bounce limits.',
  schema: z.strictObject({
    spf: record.describe('SPF TXT value.'),
    dkim: record.describe('DKIM public TXT value.'),
    dmarc: record.describe('DMARC TXT value.'),
    days: z.union([z.literal(14), z.literal(28)]).default(14),
    startDaily: volume.default(50),
    targetDaily: volume.describe('Final daily send volume.'),
    spamRateBps: rate,
    bounceRateBps: rate,
  }),
  run,
};
