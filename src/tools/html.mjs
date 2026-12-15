import { Parser } from 'htmlparser2';
import { z } from 'zod/v4';
import { byteSize } from '../lib/common.mjs';
import { templateStats } from '../lib/template.mjs';

const limit = 102400;
const warning = 90 * 1024;
const optOut = /unsubscribe|opt[-_]?out/i;

function run({ html }) {
  const bytes = byteSize(html, 2 * 1024 * 1024);
  const willClipInGmail = bytes >= limit;
  const fixes = [];
  const add = (category, fix, penalty) => fixes.push({ category, fix, penalty });
  let images = 0;
  let missingAlt = 0;
  let pngLogos = 0;
  let colorScheme = false;
  let unsubscribe = false;
  let hidden = 0;
  let anchor = false;
  const text = [];
  const styles = [];
  const skipped = new Set(['head', 'title', 'script', 'style']);
  let inStyle = false;
  new Parser({
    onopentag(tag, attrs) {
      if (skipped.has(tag)) hidden++;
      if (tag === 'style') inStyle = true;
      if (attrs.style) styles.push(attrs.style);
      if (attrs.bgcolor) styles.push(attrs.bgcolor);
      if (tag === 'meta' && /^color-scheme$/i.test(attrs.name) && /\bdark\b/i.test(attrs.content)) {
        colorScheme = true;
      }
      if (hidden) return;
      if (tag === 'img') {
        images++;
        if (!Object.hasOwn(attrs, 'alt')) missingAlt++;
        if (
          /\.png(?:[?#]|$)|^data:image\/png/i.test(attrs.src) &&
          /logo/i.test([attrs.src, attrs.alt, attrs.class, attrs.id].join(' '))
        )
          pngLogos++;
      }
      if (tag === 'a') {
        anchor = Boolean(attrs.href?.trim() && !/^(?:#|javascript:)/i.test(attrs.href.trim()));
        if (anchor && optOut.test(attrs.href)) unsubscribe = true;
      }
    },
    onclosetag(tag) {
      if (skipped.has(tag)) hidden--;
      if (tag === 'style') inStyle = false;
      if (tag === 'a') anchor = false;
    },
    ontext(value) {
      if (inStyle) styles.push(value);
      if (hidden) return;
      if ((anchor && optOut.test(value)) || /\{%-?\s*unsubscribe\b/i.test(value)) unsubscribe = true;
      text.push(value);
    },
  }).end(html);
  const css = styles.join(' ');
  colorScheme ||= /(?:^|[;{\s])color-scheme\s*:[^;{}]*\bdark\b/i.test(css);
  const darkQuery = /prefers-color-scheme\s*:\s*dark\b/i.test(css);
  const pureColors = /#(?:000(?:000)?|fff(?:fff)?)\b/i.test(css);
  const template = templateStats(html, true);
  const textChars = [...text.join('').replace(/\s+/g, '')].length;
  const imageHeavy = images > 0 && textChars < 40 * images;
  if (willClipInGmail) add('clipping', 'Trim HTML below the clipping limit before sending.', 35);
  else if (bytes >= warning) add('clipping', 'Leave space for tracking and template expansion.', 10);
  if (missingAlt) add('accessibility', 'Add alt attributes. Use empty alt for decorative images.', 10);
  if (imageHeavy) add('content', 'Move essential image copy into live text.', 10);
  if (!colorScheme) add('darkMode', 'Declare light and dark color-scheme support.', 5);
  if (!darkQuery) add('darkMode', 'Add a prefers-color-scheme dark media query.', 5);
  if (pngLogos) add('darkMode', 'Check PNG logos for transparency and add a contrasting background.', 5);
  if (pureColors) add('darkMode', 'Test pure black and white for forced inversion.', 5);
  if (!template.balanced)
    add('template', 'Match variable delimiters and close control blocks in order.', 20);
  if (!unsubscribe) add('unsubscribe', 'Add a visible unsubscribe link or Klaviyo unsubscribe tag.', 20);
  return {
    readinessScore: Math.max(0, 100 - fixes.reduce((sum, f) => sum + f.penalty, 0)),
    bytes,
    willClipInGmail,
    headroomBytes: limit - bytes,
    clipRisk: willClipInGmail ? 'clipped' : bytes >= warning ? 'warning' : 'safe',
    content: {
      images,
      missingAlt,
      textChars,
      imagesPer100Chars: textChars ? (images * 100) / textChars : null,
      imageHeavy,
    },
    darkMode: { colorScheme, darkQuery, pngLogoHazards: pngLogos, pureColors },
    template,
    unsubscribe,
    fixes,
  };
}

export const html = {
  name: 'audit_klaviyo_html_clip_darkmode',
  title: 'Audit Klaviyo HTML and dark mode',
  description:
    'Measure exact UTF-8 headroom to 102,400 bytes and check images, dark mode, template syntax and unsubscribe links.',
  schema: z.strictObject({ html: z.string().describe('Complete email HTML source up to 2 MiB.') }),
  run,
};
