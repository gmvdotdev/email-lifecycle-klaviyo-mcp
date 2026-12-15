#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { homepage, serverInfo } from '../src/lib/package.mjs';
import { createEmailLifecycleServer, tools } from '../src/server.mjs';

const { name, version } = serverInfo;
const args = process.argv.slice(2);
if (args.length === 0) {
  const server = createEmailLifecycleServer();
  process.stdout.on('error', (error) => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
  await server.connect(new StdioServerTransport());
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, async () => {
      await server.close();
      process.exit(0);
    });
  }
} else if (args.length === 1 && ['-v', '--version', '-h', '--help'].includes(args[0])) {
  console.log(`${name} v${version}`);
  if (args[0] === '-h' || args[0] === '--help') {
    console.log(
      `Usage: ${name} [--version | --help]\nNo arguments starts offline, read-only MCP over stdio.`,
    );
    for (const tool of tools) console.log(`  ${tool.name}  ${tool.title}`);
  }
  console.log(homepage);
  console.log(new URL('/free-tools/rfm-segment-calculator', homepage).href);
} else {
  console.error(`Unknown arguments. Run ${name} --help.`);
  process.exitCode = 2;
}
