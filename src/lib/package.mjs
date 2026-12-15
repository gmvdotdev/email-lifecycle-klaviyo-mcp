import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
export const homepage = pkg.homepage;
export const serverInfo = { name: Object.keys(pkg.bin)[0], version: pkg.version };
