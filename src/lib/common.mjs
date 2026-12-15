export class DomainError extends Error {
  constructor(code, message, record) {
    super(message);
    this.code = code;
    this.record = record;
  }
}

export function byteSize(text, maxBytes) {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > maxBytes) throw new DomainError('PAYLOAD_TOO_LARGE', `Maximum size is ${maxBytes} bytes.`);
  if (!text.trim()) throw new DomainError('EMPTY_INPUT', 'Supply non-blank input.');
  return bytes;
}

export function result(structuredContent) {
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent };
}

export function failure({ code, message, record }) {
  return { ...result({ error: { code, message, ...(record ? { record } : {}) } }), isError: true };
}

export function execute(tool, args) {
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Avoid echoing untrusted values or unknown property names in errors.
    const path = issue.path.join('.') || 'arguments';
    return failure({ code: 'INVALID_INPUT', message: `Check ${path} (${issue.code}).` });
  }
  try {
    return result(tool.run(parsed.data));
  } catch (err) {
    if (err instanceof DomainError) return failure(err);
    throw err;
  }
}
