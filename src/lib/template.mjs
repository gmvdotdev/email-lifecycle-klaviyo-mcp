// Check delimiters in source order, including control block nesting.
const blocks = new Set(['if', 'unless', 'for', 'case', 'with', 'block', 'capture', 'comment', 'raw']);

export function templateStats(text, html = false) {
  let pending;
  let inStyle = false;
  const stack = [];
  let errors = 0;
  let variables = 0;
  let missingFallbacks = 0;
  for (const match of text.matchAll(/<\/?style\b|\{\{|\{%|%\}|\}\}/gi)) {
    const token = match[0];
    if (token[0] === '<') {
      inStyle = html && token[1] !== '/';
      continue;
    }
    // A media query can end with two adjacent CSS braces.
    if (inStyle && !pending && token === '}}') continue;
    if (token[0] === '{') {
      if (pending) errors++;
      pending = { end: token === '{{' ? '}}' : '%}', start: match.index + 2 };
      continue;
    }
    if (pending?.end !== token) {
      errors++;
    } else {
      const body = text.slice(pending.start, match.index).replace(/^-|-$/g, '').trim();
      if (!body) errors++;
      else if (token === '}}') {
        variables++;
        const fallback = /\|\s*default\s*:\s*(?:"([^"]*)"|'([^']*)'|([\w.]+))/i.exec(body);
        if (!fallback || !(fallback[1] ?? fallback[2] ?? fallback[3]).trim()) missingFallbacks++;
      } else {
        const tag = body.split(/\s+/, 1)[0];
        if (blocks.has(tag)) stack.push(tag);
        if (tag.startsWith('end') && blocks.has(tag.slice(3)) && stack.pop() !== tag.slice(3)) errors++;
      }
    }
    pending = undefined;
  }
  errors += stack.length + Number(Boolean(pending));
  return { balanced: errors === 0, errors, variables, missingFallbacks };
}
