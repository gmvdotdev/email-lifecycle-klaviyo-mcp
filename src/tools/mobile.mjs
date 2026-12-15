import { z } from 'zod/v4';
import { DomainError } from '../lib/common.mjs';
import { templateStats } from '../lib/template.mjs';

const budgets = { iosMail: [35, 41], gmailMobile: [38, 42], desktop: [60, 60] };
const phrases = [
  ['FREE!!!', /\bfree!{3,}/i],
  ['ACT NOW', /\bact\s+now\b/i],
  ['100% GUARANTEED', /\b100%\s+guaranteed\b/i],
  ['$$$', /\${3,}/],
];
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

function inspect(text) {
  const padding = /[\u200B\u200C\u2060\uFEFF\u00A0]|\u200D(?!\p{Extended_Pictographic})/gu;
  const invisibleCount = text.match(padding)?.length ?? 0;
  const visible = text.replace(padding, '').trim();
  const chars = [...segmenter.segment(visible)].length;
  const clients = Object.fromEntries(
    Object.entries(budgets).map(([client, [min, max]]) => [
      client,
      {
        min,
        max,
        safeRemaining: min - chars,
        overBy: Math.max(0, chars - max),
        truncation: chars > max ? 'likely' : chars > min ? 'possible' : 'unlikely',
      },
    ]),
  );
  const spamTriggers = phrases.filter(([, re]) => re.test(visible)).map(([name]) => name);
  const letters = visible.replace(/[^a-z]/gi, '');
  if (letters.length >= 8 && letters.replace(/[^A-Z]/g, '').length * 10 >= letters.length * 7) {
    spamTriggers.push('ALL CAPS');
  }
  const template = templateStats(visible);
  return { chars, clients, invisibleCount, spamTriggers, template };
}

function run({ subject, preheader }) {
  const headline = inspect(subject);
  if (!headline.chars) throw new DomainError('EMPTY_SUBJECT', 'Supply a visible subject.');
  const preview = inspect(preheader);
  let score = preview.chars ? 100 : 85;
  for (const part of [headline, preview]) {
    score -= part.spamTriggers.length * 10 + part.template.missingFallbacks * 10;
    if (!part.template.balanced) score -= 10;
    if (part.invisibleCount) score -= 10;
    if (part.chars > 41) score -= 10;
    else if (part.chars > 35) score -= 5;
  }
  return {
    score: Math.max(0, score),
    subject: headline,
    preheader: preview,
    previewClean: preview.chars > 0 && preview.invisibleCount === 0,
  };
}

export const mobile = {
  name: 'lint_subject_preheader_mobile',
  title: 'Check mobile subject and preheader budgets',
  description:
    'Grade visible character budgets across iOS Mail, Gmail Mobile and desktop. Flag hidden padding, spam phrases and missing personalization defaults.',
  schema: z.strictObject({
    subject: z.string().max(4096).describe('Subject line including any personalization tags.'),
    preheader: z.string().max(4096).default('').describe('Preview copy before inbox truncation.'),
  }),
  run,
};
