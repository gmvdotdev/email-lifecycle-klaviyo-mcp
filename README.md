# GMV Email Lifecycle & Klaviyo MCP
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gmvdotdev-email-lifecycle-klaviyo-mcp-0a74ffc9/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gmvdotdev-email-lifecycle-klaviyo-mcp-0a74ffc9)


[GMV tool page](https://gmv.dev/tools/gmv-email-lifecycle-klaviyo-mcp) · [Source](https://github.com/gmvdotdev/email-lifecycle-klaviyo-mcp) · [MIT](LICENSE)

Use six read-only stdio tools to review an email, plan a sending-domain warmup, and estimate retention profit from your own inputs. The server runs locally on Node.js 20 or later. It needs no credentials, sends no mail, resolves no DNS names and makes no changes to Klaviyo or Shopify.

- npm package `@gmvdotdev/email-lifecycle-klaviyo-mcp`, version `1.0.0`
- MCP registry identity `dev.gmv/email-lifecycle-klaviyo-mcp`
- Executable `gmv-email-lifecycle-klaviyo-mcp`

## Run from a local checkout

From this package directory, install the locked dependencies and check the CLI. With a populated npm cache, use `npm ci --offline`.

```sh
npm ci --ignore-scripts
node bin/email-lifecycle-klaviyo-mcp.mjs --version
node bin/email-lifecycle-klaviyo-mcp.mjs --help
node bin/email-lifecycle-klaviyo-mcp.mjs
```

The last command waits for MCP messages on stdin. Only JSON-RPC messages go to stdout in server mode. Use absolute paths in your client. If your desktop client cannot find `node`, give it the absolute path to Node too.

### Claude Code

```sh
claude mcp add --transport stdio gmv-email -- node "$PWD/bin/email-lifecycle-klaviyo-mcp.mjs"
```

### Codex

```sh
codex mcp add gmv-email -- node "$PWD/bin/email-lifecycle-klaviyo-mcp.mjs"
```

### Cursor, Claude Desktop and Windsurf

Merge this entry into Cursor's `.cursor/mcp.json`, Claude Desktop's `claude_desktop_config.json` or Windsurf's `mcp_config.json`. For VS Code use `servers` as the top-level key in `.vscode/mcp.json` and set the entry's `type` to `stdio`.

```json
{
  "mcpServers": {
    "gmv-email": {
      "command": "node",
      "args": ["/absolute/path/email-lifecycle-klaviyo-mcp/bin/email-lifecycle-klaviyo-mcp.mjs"]
    }
  }
}
```

### Docker

```sh
docker build -t gmv-email-lifecycle-klaviyo-mcp:1.0.0 .
docker run --rm -i --network=none gmv-email-lifecycle-klaviyo-mcp:1.0.0
```

The image runs as `node` with no listening port. Keep stdin open with `-i` and omit TTY allocation. For an offline build, pre-cache the pinned Node 22 Alpine base and put an uncompressed `.npm-cache.tar` containing the lockfile's `_cacache/content-v2` blobs at the package root. BuildKit mounts the archive for the install step only. Without the archive, building the image requires npm registry access. Runtime needs no connectivity.

## Campaign review

Use the [RFM Segment Calculator](https://gmv.dev/free-tools/rfm-segment-calculator) to explore a cohort, then plan outreach with [VIP & Win-Back RFM Campaign](https://gmv.dev/tools/vip-winback-rfm-campaign). Run the HTML, copy and compliance tools on each draft from [Abandoned Cart Lifecycle Kit](https://gmv.dev/tools/abandoned-cart-lifecycle-kit) before modelling the offer.

Each tool returns JSON in `content[0].text` and the same object in `structuredContent`. Invalid inputs include `isError: true` with `error.code`, `error.message` and a logical CSV record number when applicable. A low score or failed policy check is a successful audit. All tools explicitly declare read-only, idempotent, non-destructive, closed-world annotations.

### `audit_klaviyo_html_clip_darkmode`

Pass the complete `html` string, up to 2 MiB. The model warns at 92,160 UTF-8 bytes and sets `willClipInGmail` at **102,400 bytes inclusive**. Signed `headroomBytes` can be negative. Check the final expanded source to account for tracking links and merge tags.

`readinessScore` starts at 100 and subtracts the penalties shown in `fixes`, with a floor of zero. The audit flags fewer than 40 non-whitespace text characters per image, missing alt attributes, missing dark-mode declarations, pure black or white, PNG logo candidates, unbalanced template delimiters or control blocks, and missing opt-out links. It cannot see actual pixel transparency, rendered contrast or the inbox's final HTML.

### `audit_email_deliverability_warmup`

Supply TXT values as `spf`, `dkim` and `dmarc`, along with `targetDaily`. Use only the public DKIM record. Quoted TXT chunks are supported. The SPF count covers direct lookup mechanisms and redirects. Nested includes require separate review. RSA public key lengths are read from DER, and Ed25519 uses a 32-byte check. The DMARC checklist expects a policy and aggregate reporting mailbox.

`days` accepts 14 (default) or 28. The daily plan starts at `startDaily` (default 50) and adds the rounded volume gap times the squared fraction of days elapsed. Report observed `spamRateBps` and `bounceRateBps` in integer basis points. A failed DNS check, spam rate at least 30 bps (0.3%) or bounce rate at least 200 bps (2%) sets `pauseRamp`. Unreported rates return `null`. Review actual feedback before increasing sends.

### `segment_rfm_churn_cohorts`

```json
{
  "csvText": "customer_id,order_date,order_total,channel\nA1,2026-01-01,39.99,email\nA1,2026-01-02,20.01,store\nB2,2026-04-01,25.00,store",
  "asOfDate": "2026-04-01"
}
```

Use opaque IDs and one order per record. Dates use UTC `YYYY-MM-DD`. Amounts are non-negative decimal major units in a single currency with up to two decimal places. `channel` is optional. The RFC 4180 parser allows 5 MiB, 10,000 data records and 256 columns. It rejects duplicate, empty and reserved headers. The header is logical record 1. Quoted newlines stay inside their record.

The latest order date is the default cutoff. Tied dates, order counts and lifetime spend receive the same Hazen midrank quintile. Higher digits in `rfmCounts` mean more recent, frequent and valuable customers, in that order. Only aggregate counts and revenue leave the tool. Never put personal data into client logs or evaluation fixtures.

At 180 days since the last order the default segment is Lost. From 60 days up to that point, a top-two frequency or monetary quintile takes priority as Cant Lose Them. Other inactive customers become At Risk at 60 days, then Hibernating at 90. Tune `atRiskDays`, `inactiveDays` and `lostDays` in ascending order. Active repeat buyers scoring at least 4 on all dimensions become Champions, other repeat buyers with frequency at least 3 become Loyal, and remaining active shoppers become Potential Loyalists.

### `model_lifecycle_flow_revenue`

```json
{
  "monthlySessions": 10000,
  "monthlyGmvCents": 1000000,
  "flows": [{
    "name": "abandoned_cart",
    "triggerRateBps": 1000,
    "openRateBps": 5000,
    "clickRateBps": 2000,
    "conversionRateBps": 1000,
    "aovCents": 4999,
    "grossMarginBps": 6000,
    "discountBps": 1000,
    "sendCostCents": 1
  }]
}
```

Include each of `welcome_series`, `abandoned_cart`, `browse_abandonment`, `post_purchase`, `vip_winback` and `sunset_unengaged` at most once. Supply `monthlyTriggers` directly or derive it from `monthlySessions` and `triggerRateBps`. Use integer cents and integer basis points (10,000 = 100%).

The example models 1,000 triggers, 500 opens, 100 clicks and 10 orders. The model applies `incrementalityBps` (default 10,000) to expected orders. Use a holdout estimate and avoid overlapping attribution across flows. Discounted revenue is 44,991 cents. Contribution uses the original margin less the discount, then subtracts send cost for all triggered messages (`sendsPerTrigger` defaults to one). This gives 23,995 cents of monthly contribution.

BigInt calculations retain fractional expected orders and round final amounts to cents, with ties away from zero. Annual values multiply rounded monthly figures by 12. Shares round to the nearest basis point. Zero denominators yield `null`. Unsafe JSON integers return an error. `highestRoiLever` compares positive contribution lift from adding up to 100 bps to each funnel rate, capped at 100%, per unit of current send spend. Positive zero-spend gains take priority. Estimates assume equal implementation effort.

### `audit_email_compliance_policy`

Supply unfolded `headers` (From, Subject, List-Unsubscribe, List-Unsubscribe-Post), visible `footer` text, `optOutDays` and boolean attestations `fromAccurate`, `subjectAccurate`, `euOptIn` and `caOptIn`. The checklist covers CAN-SPAM, GDPR, CASL and Google/Yahoo 2024+ bulk sender signals. RFC 8058 checks require an angle-bracketed secure URL and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. The bulk check requires processing within two days.

`complianceScore` is the percentage of distinct checks passed. Each jurisdiction lists its own blockers. Postal recognition uses English street and PO box patterns. Have a reviewer verify local address formats, consent records, legal exceptions, authentication and endpoint behavior. The result is a screening aid and cannot certify compliance.

### `lint_subject_preheader_mobile`

Supply `subject` and optional `preheader`. Both get grapheme-based budget estimates for iOS Mail (35–41), Gmail Mobile (38–42) and desktop (60). Results flag invisible padding, promotional phrases, excessive capitals and personalizations without a nonempty `default:` fallback. Template lengths use the supplied text. Actual space depends on the rendered values, device and font.

## Verification

Run `npm run check` and `npm test` in the package. The tests exercise domain behavior and a real SDK stdio client. From the GMV monorepo root, run the following with Docker available.

```sh
node scripts/qa-mcp.mjs --dir mcp-servers/email-lifecycle-klaviyo-mcp
```

[Evaluation cases](eval/cases.json) use synthetic data. The harness refreshes the [mcp-v1 proof](eval/mcp-proof.json) with live tool traces, assertions and container verification.
