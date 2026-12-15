import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/lib/common.mjs';
import { html } from '../src/tools/html.mjs';
import { warmup } from '../src/tools/warmup.mjs';
import { compliance } from '../src/tools/compliance.mjs';
import { mobile } from '../src/tools/mobile.mjs';

const audit = (source) => execute(html, { html: source }).structuredContent;
const validRecords = {
  spf: 'v=spf1 include:sender.example -all',
  dkim: 'v=DKIM1; k=ed25519; p=AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
  dmarc: 'v=DMARC1; p=reject; rua=mailto:reports@example.org',
  targetDaily: 5000,
};
const warm = (options) => execute(warmup, { ...validRecords, ...options }).structuredContent;
const headers = {
  From: 'Shop <shop@example.org>',
  Subject: 'Your weekly edit',
  'List-Unsubscribe': '<mailto:out@example.org>, <https://example.org/u/1>',
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
};
const campaign = {
  headers,
  footer: 'Unsubscribe | 14 Market Street, Boston, MA 02111',
  fromAccurate: true,
  subjectAccurate: true,
  euOptIn: true,
  caOptIn: true,
  optOutDays: 2,
};
const policy = (options) => execute(compliance, { ...campaign, ...options }).structuredContent;
const lint = (subject, preheader = 'New ideas for the week') =>
  execute(mobile, { subject, preheader }).structuredContent;

for (const [bytes, risk] of [
  [92159, 'safe'],
  [92160, 'warning'],
  [102399, 'warning'],
  [102400, 'clipped'],
  [102401, 'clipped'],
]) {
  test(`Gmail UTF-8 boundary ${bytes} with emoji and accented copy`, () => {
    const result = audit('🎁é' + 'x'.repeat(bytes - 6));
    assert.equal(result.bytes, bytes);
    assert.equal(result.clipRisk, risk);
    assert.equal(result.willClipInGmail, risk === 'clipped');
    assert.equal(result.headroomBytes, 102400 - bytes);
  });
}
test('CSS braces do not unbalance Liquid and dark-mode ready template scores 100', () => {
  const out =
    audit(`<meta name="color-scheme" content="light dark"><style>@media(prefers-color-scheme:dark){p{color:#222}}</style>
  {% if customer %}Hi {{ customer.name | default: 'friend' }}{% endif %}<a href="{% unsubscribe_link %}">Leave</a>`);
  assert.equal(out.readinessScore, 100);
  assert.equal(out.template.balanced, true);
  assert.equal(out.template.variables, 1);
  assert.deepEqual(out.fixes, []);
});
test('counts visible copy only, distinguishes decorative alt and flags PNG risk', () => {
  const out = audit(
    '<style>p{color:#FFFFFF}</style><!-- <img> --><script>ignore</script><IMG SRC="logo.PNG?v=2"><img alt="">Hello',
  );
  assert.deepEqual(out.content, {
    images: 2,
    missingAlt: 1,
    textChars: 5,
    imagesPer100Chars: 40,
    imageHeavy: true,
  });
  assert.equal(out.darkMode.pngLogoHazards, 1);
  assert.ok(out.darkMode.pureColors);
  assert.ok(out.fixes.some((f) => f.category === 'accessibility'));
});
test('misordered or empty delimiters and unclosed control blocks are flagged', () => {
  for (const source of [
    '}} {{',
    '{% if x %}{% for y %}{% endif %}{% endfor %}',
    '{{ name %}',
    '{% if x %}',
    '{{ }}',
  ]) {
    assert.equal(audit(source).template.balanced, false);
  }
});
test('unsubscribe must be a link or renderable tag, not just copy', () => {
  assert.equal(audit('Unsubscribe now').unsubscribe, false);
  assert.equal(audit('<a href="#">Unsubscribe</a>').unsubscribe, false);
  assert.equal(audit('{% unsubscribe %}').unsubscribe, true);
  assert.equal(audit('<a href="/u">Unsubscribe</a>').unsubscribe, true);
});
test('empty and oversized HTML return domain errors', () => {
  for (const source of ['  ', 'é'.repeat(1048577)])
    assert.equal(execute(html, { html: source }).isError, true);
});
test('SPF limit is inclusive at ten direct mechanisms, excluding literal IPs', () => {
  const terms = 'include:sender.example '.repeat(10);
  const ten = warm({ spf: 'v=spf1 ' + terms + 'ip4:192.0.2.1 ~all' }).dns.spf;
  assert.equal(ten.directLookups, 10);
  assert.equal(ten.pass, true);
  const eleven = warm({ spf: 'v=spf1 ' + terms + 'mx -all' }).dns.spf;
  assert.equal(eleven.directLookups, 11);
  assert.equal(eleven.exceedsLimit, true);
  assert.equal(eleven.pass, false);
});
test('SPF qualifiers, CIDRs, exists, ptr and redirect are counted offline', () => {
  const out = warm({
    spf: '"v=spf1 +a/24 ~mx:mx.example " "exists:x ptr redirect=sender.example -all"',
  });
  assert.equal(out.dns.spf.directLookups, 5);
});
test('allow-all and missing terminators block the ramp', () => {
  for (const suffix of ['all', '+all', '?all', 'a', '+all -all']) {
    assert.equal(warm({ spf: 'v=spf1 ' + suffix }).pauseRamp, true);
  }
});
test('DKIM checks public key encoding and decoded length', () => {
  assert.equal(warm().dns.dkim.keyBits, 256);
  for (const dkim of ['v=DKIM1; p=', 'p=!!!', 'k=ed25519; p=YQ==', 'p=YWJj', 'v=DKIM2; p=YQ==']) {
    assert.equal(warm({ dkim }).dns.dkim.pass, false);
  }
});
test('DMARC requires version, unique policy and aggregate destination', () => {
  for (const dmarc of [
    'p=none',
    'v=DMARC1; p=reject',
    'v=DMARC1; p=bad; rua=mailto:x@example.org',
    'v=DMARC1; p=none; p=reject; rua=mailto:x@example.org',
  ]) {
    assert.equal(warm({ dmarc }).dns.dmarc.pass, false);
  }
  for (const p of ['none', 'quarantine', 'reject']) {
    assert.equal(warm({ dmarc: `v=DMARC1; p=${p}; rua=mailto:x@example.org` }).dns.dmarc.pass, true);
  }
});
test('14 and 28 day schedules are monotonic, bounded and deterministic', () => {
  for (const days of [14, 28]) {
    const { schedule } = warm({ days });
    assert.equal(schedule.length, days);
    assert.deepEqual(schedule[0], { day: 1, volume: 50 });
    assert.deepEqual(schedule.at(-1), { day: days, volume: 5000 });
    assert.ok(schedule.every((row, i) => !i || row.volume >= schedule[i - 1].volume));
    assert.deepEqual(schedule, warm({ days }).schedule);
  }
});
test('strict spam and bounce ceilings never treat omitted rates as measured', () => {
  assert.equal(warm().guardrails.spamOk, null);
  assert.equal(warm({ spamRateBps: 29, bounceRateBps: 199 }).pauseRamp, false);
  assert.equal(warm({ spamRateBps: 30 }).pauseRamp, true);
  assert.equal(warm({ bounceRateBps: 200 }).pauseRamp, true);
});
test('invalid warmup period, daily volume, or rate is an input error', () => {
  for (const options of [{ days: 21 }, { targetDaily: 49 }, { spamRateBps: -1 }, { startDaily: 0 }]) {
    assert.equal(execute(warmup, { ...validRecords, ...options }).isError, true);
  }
});
test('complete header and consent evidence passes every checklist', () => {
  const out = policy();
  assert.equal(out.complianceScore, 100);
  assert.deepEqual(out.blockers, []);
  assert.ok(Object.values(out.jurisdictions).every((j) => j.pass));
});
test('RFC 8058 needs both a secure bracketed URI and the exact POST token', () => {
  for (const url of [
    '<mailto:out@example.org>',
    '<http://example.org/u>',
    'https://example.org/u',
    '<https://>',
  ]) {
    assert.deepEqual(
      policy({ headers: { ...headers, 'List-Unsubscribe': url } }).jurisdictions.googleYahoo.blockers,
      ['oneClickUrl'],
    );
  }
  for (const post of ['', 'List-Unsubscribe=One-Click extra', 'One-Click']) {
    assert.deepEqual(policy({ headers: { ...headers, 'List-Unsubscribe-Post': post } }).blockers, [
      'oneClickPost',
    ]);
  }
});
test('header names are case insensitive and injected lines are rejected', () => {
  assert.equal(
    policy({
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    }).complianceScore,
    100,
  );
  for (const bad of [{ from: 'x' }, { Subject: 'Sale\r\nBcc: x' }]) {
    assert.equal(execute(compliance, { ...campaign, headers: { ...headers, ...bad } }).isError, true);
  }
});
test('consent, accurate identity and two-day processing are independent blockers', () => {
  const out = policy({
    euOptIn: false,
    caOptIn: false,
    fromAccurate: false,
    subjectAccurate: false,
    optOutDays: 3,
  });
  assert.deepEqual(out.jurisdictions.gdpr.blockers, ['euOptIn']);
  assert.deepEqual(out.jurisdictions.casl.blockers, ['caOptIn', 'accurateFrom']);
  assert.deepEqual(out.jurisdictions.canSpam.blockers, ['accurateFrom', 'accurateSubject']);
  assert.deepEqual(out.jurisdictions.googleYahoo.blockers, ['optOutWithinTwoDays']);
});
test('footer evidence cannot be inferred from header links', () => {
  assert.deepEqual(policy({ footer: 'Copyright 2026' }).blockers, ['footerOptOut', 'postalAddress']);
  assert.deepEqual(policy({ footer: 'Opt out • P.O. Box 12' }).blockers, []);
});
test('mobile cutoffs distinguish possible and likely truncation', () => {
  for (const [client, lo, hi] of [
    ['iosMail', 35, 41],
    ['gmailMobile', 38, 42],
    ['desktop', 60, 60],
  ]) {
    assert.equal(lint('a'.repeat(lo)).subject.clients[client].truncation, 'unlikely');
    if (hi > lo) assert.equal(lint('a'.repeat(hi)).subject.clients[client].truncation, 'possible');
    const over = lint('abc', 'a'.repeat(hi + 1)).preheader.clients[client];
    assert.equal(over.truncation, 'likely');
    assert.equal(over.overBy, 1);
  }
});
test('grapheme counting preserves family emoji and combining marks', () => {
  assert.equal(lint('👩‍👩‍👦e\u0301').subject.chars, 2);
});
test('invisible preview padding is flagged without consuming visible budget', () => {
  const out = lint('New', 'Try\u200B\u200C\uFEFF');
  assert.equal(out.previewClean, false);
  assert.equal(out.preheader.chars, 3);
  assert.equal(out.preheader.invisibleCount, 3);
});
test('spam triggers and all caps are separately actionable', () => {
  const out = lint('FREE!!! ACT NOW $$$', '100% GUARANTEED');
  assert.deepEqual(out.subject.spamTriggers, ['FREE!!!', 'ACT NOW', '$$$', 'ALL CAPS']);
  assert.ok(out.preheader.spamTriggers.includes('100% GUARANTEED'));
});
test('each variable needs a nonempty fallback', () => {
  assert.equal(
    lint("{{ first_name|default:'friend' }} {{ last_name }}").subject.template.missingFallbacks,
    1,
  );
  assert.equal(lint("{{ name|default:'' }}").subject.template.missingFallbacks, 1);
  assert.equal(execute(mobile, { subject: '\u200b' }).isError, true);
});

test('SPF validates literal IPv4 and IPv6 addresses and prefix lengths', () => {
  for (const term of ['ip4:999.0.0.2', 'ip4:192.0.2.1/33', 'ip6:example.org', 'ip6:2001:db8::1/129']) {
    assert.equal(warm({ spf: 'v=spf1 ' + term + ' -all' }).dns.spf.pass, false);
  }
  assert.equal(warm({ spf: 'v=spf1 ip4:192.0.2.0/24 ip6:2001:db8::/32 -all' }).dns.spf.pass, true);
});

test('DKIM reads the actual RSA modulus size from a DER public key', () => {
  // Synthetic PKCS#1 fixture with a 2048-bit modulus and public exponent 65537.
  const der = Buffer.from('3082010a0282010100' + 'ab'.repeat(256) + '0203010001', 'hex');
  const result = warm({ dkim: 'v=DKIM1; k=rsa; p=' + der.toString('base64') }).dns.dkim;
  assert.equal(result.keyBits, 2048);
  assert.equal(result.pass, true);
});
