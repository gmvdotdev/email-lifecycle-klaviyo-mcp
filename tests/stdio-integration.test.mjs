import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const binary = fileURLToPath(new URL('../bin/email-lifecycle-klaviyo-mcp.mjs', import.meta.url));
const { cases } = JSON.parse(readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8'));

test('CLI flags expose both canonical URLs, bad flags keep stdout empty', () => {
  for (const flag of ['--help', '--version', '--unexpected']) {
    const { status, stdout } = spawnSync(process.execPath, [binary, flag], {
      encoding: 'utf8',
      timeout: 10000,
    });
    if (flag === '--unexpected') {
      assert.equal(status, 2);
      assert.equal(stdout, '');
    } else {
      assert.equal(status, 0);
      assert.match(stdout, /gmv-email-lifecycle-klaviyo-mcp v1\.0\.0/);
      assert.ok(stdout.includes('https://gmv.dev/tools/gmv-email-lifecycle-klaviyo-mcp'));
      assert.ok(stdout.includes('https://gmv.dev/free-tools/rfm-segment-calculator'));
    }
  }
});

test('real SDK stdio discovery, annotations, deterministic results and errors', async (t) => {
  const client = new Client({ name: 'lifecycle-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [binary], stderr: 'pipe' }),
  );
  assert.equal(client.getServerVersion().name, 'gmv-email-lifecycle-klaviyo-mcp');
  const { tools } = await client.listTools();
  assert.equal(tools.length, 6);
  for (const tool of tools) {
    assert.deepEqual(tool.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    const sample = cases.find((c) => c.tool === tool.name && !c.expectError);
    const request = { name: tool.name, arguments: sample.arguments };
    const response = await client.callTool(request);
    assert.ok(!response.isError);
    assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
    assert.deepEqual(response, await client.callTool(request));
    const invalid = await client.callTool({ name: tool.name, arguments: {} });
    assert.equal(invalid.isError, true);
    assert.deepEqual(JSON.parse(invalid.content[0].text), invalid.structuredContent);
    assert.equal(invalid.structuredContent.error.code, 'INVALID_INPUT');
  }
});
