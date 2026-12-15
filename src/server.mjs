import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { execute, failure } from './lib/common.mjs';
import { serverInfo } from './lib/package.mjs';
import { html } from './tools/html.mjs';
import { warmup } from './tools/warmup.mjs';
import { rfm } from './tools/rfm.mjs';
import { flows } from './tools/flows.mjs';
import { compliance } from './tools/compliance.mjs';
import { mobile } from './tools/mobile.mjs';

export const tools = [html, warmup, rfm, flows, compliance, mobile];

export function createEmailLifecycleServer() {
  const server = new Server(serverInfo, { capabilities: { tools: {} } });
  const definitions = tools.map(({ name, title, description, schema }) => ({
    name,
    title,
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  }));
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: definitions }));
  // Validate here so schema failures and domain errors share the same structured envelope.
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const tool = tools.find((t) => t.name === params.name);
    if (!tool) return failure({ code: 'UNKNOWN_TOOL', message: 'Select a tool from tools/list.' });
    return execute(tool, params.arguments ?? {});
  });
  return server;
}
