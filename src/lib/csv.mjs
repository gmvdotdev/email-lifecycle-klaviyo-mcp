import { byteSize, DomainError } from './common.mjs';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_ROWS = 10_000;
const blocked = new Set(['__proto__', 'constructor', 'prototype']);

export function parseSafeCsv(text) {
  byteSize(text, MAX_CSV_BYTES);
  let i = text.startsWith('\uFEFF') ? 1 : 0;
  let headers;
  const rows = [];
  while (i < text.length) {
    const record = headers ? rows.length + 2 : 1;
    const fail = (code, message) => {
      throw new DomainError(code, message, record);
    };
    if (record > MAX_CSV_ROWS + 1) fail('ROW_LIMIT', 'At most 10,000 orders are supported.');
    const cells = [];
    do {
      if (cells.length >= 256) fail('COLUMN_LIMIT', 'At most 256 columns are supported.');
      if (text[i] === '"') {
        const start = ++i;
        while (i < text.length) {
          if (text[i] !== '"') i++;
          else if (text[i + 1] === '"') i += 2;
          else break;
        }
        if (i === text.length) fail('MALFORMED_CSV', 'Unclosed quoted field.');
        cells.push(text.slice(start, i++).replaceAll('""', '"'));
        if (i < text.length && !',\r\n'.includes(text[i])) {
          fail('MALFORMED_CSV', 'Unexpected character after closing quote.');
        }
      } else {
        const start = i;
        while (i < text.length && !',\r\n'.includes(text[i])) {
          if (text[i++] === '"') fail('MALFORMED_CSV', 'Quote in unquoted field.');
        }
        cells.push(text.slice(start, i));
      }
      if (text[i] !== ',') break;
      i++;
    } while (true);
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;

    if (!headers) {
      const names = cells.map((s) => s.trim().toLowerCase());
      if (names.some((name) => blocked.has(name))) fail('UNSAFE_HEADER', 'Reserved CSV header.');
      if (names.includes('') || new Set(names).size !== names.length) {
        fail('INVALID_HEADER', 'Headers must be unique and non-empty.');
      }
      headers = names;
      continue;
    }
    if (cells.length !== headers.length) fail('COLUMN_COUNT', 'Row width differs from the header.');
    const row = Object.create(null);
    headers.forEach((name, index) => {
      row[name] = cells[index];
    });
    rows.push(row);
  }
  if (!rows.length) throw new DomainError('NO_ROWS', 'Supply a header and at least one order.');
  return { headers, rows };
}
