import { z } from 'zod/v4';
import { DomainError } from '../lib/common.mjs';
import { homepage } from '../lib/package.mjs';

const secureScheme = new URL(homepage).protocol;

function secureLink(value) {
  return value.split(',').some((entry) => {
    const link = /^<([^<>\s]+)>$/.exec(entry.trim())?.[1];
    if (!link || !link.toLowerCase().startsWith(secureScheme + '//') || !URL.canParse(link))
      return false;
    const url = new URL(link);
    return url.protocol === secureScheme && Boolean(url.hostname) && !url.username && !url.password;
  });
}

function run({ headers, footer, optOutDays, fromAccurate, subjectAccurate, euOptIn, caOptIn }) {
  const fields = new Map();
  for (const [name, value] of Object.entries(headers)) {
    const key = name.trim().toLowerCase();
    if (!key || fields.has(key) || /[\r\n]/.test(name + value)) {
      throw new DomainError('INVALID_HEADER', 'Use unique, unfolded, single-line headers.');
    }
    fields.set(key, value.trim());
  }
  const oneClickUrl = secureLink(fields.get('list-unsubscribe') ?? '');
  const oneClickPost = /^List-Unsubscribe=One-Click$/i.test(fields.get('list-unsubscribe-post') ?? '');
  const footerOptOut = /\b(?:unsubscribe|opt[- ]?out)\b|\{%\s*unsubscribe_link\b/i.test(footer);
  const postalAddress =
    /\b(?:p\.?\s*o\.?\s+box\s+\d+|\d{1,6}\s+(?:[\w.'-]+\s+){1,6}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|blvd|boulevard|way|suite|court|ct|place|pl|parkway|pkwy))\b/i.test(
      footer,
    );
  const from = fields.get('from') ?? '';
  const address = /<([^<>]+)>$/.exec(from)?.[1] ?? from;
  const checks = {
    accurateFrom: fromAccurate && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address),
    accurateSubject: subjectAccurate && Boolean(fields.get('subject')),
    footerOptOut,
    postalAddress,
    oneClickUrl,
    oneClickPost,
    optOutWithinTwoDays: optOutDays <= 2,
    euOptIn,
    caOptIn,
  };
  const rules = {
    canSpam: ['accurateFrom', 'accurateSubject', 'postalAddress', 'footerOptOut'],
    gdpr: ['euOptIn', 'footerOptOut'],
    casl: ['caOptIn', 'accurateFrom', 'postalAddress', 'footerOptOut'],
    googleYahoo: ['oneClickUrl', 'oneClickPost', 'footerOptOut', 'optOutWithinTwoDays'],
  };
  const jurisdictions = {};
  for (const [name, keys] of Object.entries(rules)) {
    const blockers = keys.filter((key) => !checks[key]);
    jurisdictions[name] = { pass: blockers.length === 0, blockers };
  }
  const blockers = Object.keys(checks).filter((key) => !checks[key]);
  const complianceScore = Math.round(100 * (1 - blockers.length / Object.keys(checks).length));
  return { complianceScore, checks, jurisdictions, blockers };
}

export const compliance = {
  name: 'audit_email_compliance_policy',
  title: 'Audit campaign compliance signals',
  description:
    'Check a conservative CAN-SPAM, GDPR, CASL and Google/Yahoo checklist including RFC 8058, consent and a two-day opt-out. Requires human review.',
  schema: z.strictObject({
    headers: z
      .record(z.string(), z.string().max(8192))
      .describe('Unfolded From, Subject, List-Unsubscribe and List-Unsubscribe-Post fields.'),
    footer: z.string().max(16384).describe('Visible footer copy including postal address and opt-out.'),
    optOutDays: z.number().int().min(0).max(365).describe('Days to process opt-outs.'),
    fromAccurate: z.boolean().describe('Sender confirms accurate identity.'),
    subjectAccurate: z.boolean().describe('Sender confirms non-deceptive subject.'),
    euOptIn: z.boolean().describe('Explicit EU consent recorded.'),
    caOptIn: z.boolean().describe('Explicit Canadian consent recorded.'),
  }),
  run,
};
