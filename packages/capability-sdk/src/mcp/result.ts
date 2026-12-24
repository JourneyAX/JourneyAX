import type { McpCallResult, McpToolOutput } from './types';

const sizeOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? 'null', 'utf8');

/** Cuts a string to at most `maxBytes` of UTF-8 without splitting a character. */
function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let end = Math.min(text.length, maxBytes);
  while (end > 0 && Buffer.byteLength(text.slice(0, end), 'utf8') > maxBytes) end = Math.floor(end * 0.9);
  return text.slice(0, end);
}

/** Every array inside a JSON value, in traversal order. */
function arraysIn(root: unknown): unknown[][] {
  const found: unknown[][] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      found.push(node);
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(walk);
    }
  };
  walk(root);
  return found;
}

/**
 * Makes a JSON value fit in `maxBytes`. The largest list inside it is halved, again and again, until it fits; the number of items left
 * out is reported. A value with no list left to cut is replaced by the start of its text.
 */
export function capValue(value: unknown, maxBytes: number): { value: unknown; truncated: boolean; omitted: number } {
  if (sizeOf(value) <= maxBytes) return { value, truncated: false, omitted: 0 };
  const work: unknown = JSON.parse(JSON.stringify(value));
  let omitted = 0;
  for (let guard = 0; guard < 200 && sizeOf(work) > maxBytes; guard++) {
    const biggest = arraysIn(work)
      .filter((array) => array.length > 0)
      .sort((a, b) => sizeOf(b) - sizeOf(a))[0];
    if (!biggest) break;
    const keep = Math.floor(biggest.length / 2);
    omitted += biggest.length - keep;
    biggest.length = keep;
  }
  if (sizeOf(work) <= maxBytes) return { value: work, truncated: true, omitted };
  const text = truncateUtf8(JSON.stringify(value) ?? '', Math.max(0, maxBytes - 64));
  return { value: { truncatedText: text }, truncated: true, omitted };
}

/** What a server sent, as the model should get it: text or structured data, capped in size, with secrets scrubbed. */
export function normaliseToolResult(result: McpCallResult, maxBytes: number, redact: (text: string) => string = (text) => text): McpToolOutput {
  const isError = result.isError === true;
  const textParts: string[] = [];
  for (const block of result.content ?? []) {
    if (block?.type === 'text' && typeof block.text === 'string') textParts.push(block.text);
    else if (block?.type) textParts.push(`[${block.type} content omitted]`);
  }
  let text = redact(textParts.join('\n'));

  if (!isError && result.structuredContent !== undefined) {
    const scrubbed = JSON.parse(redact(JSON.stringify(result.structuredContent) ?? 'null'));
    const capped = capValue(scrubbed, maxBytes);
    return { isError, text: '', data: capped.value, truncated: capped.truncated, ...(capped.omitted ? { omitted: capped.omitted } : {}), bytes: sizeOf(capped.value) };
  }
  const truncated = Buffer.byteLength(text, 'utf8') > maxBytes;
  if (truncated) text = truncateUtf8(text, maxBytes);
  return { isError, text, truncated, bytes: Buffer.byteLength(text, 'utf8') };
}
