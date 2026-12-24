import type { DocumentType } from './types';

const MAX_CHARS = 2000; // Approximately 500 tokens
const OVERLAP_CHARS = 400;

// The caller already holds the full page and metadata. Only text is embedded.
export function chunkContent(content: string, title: string, type: DocumentType): string[] {
  if (type === 'product') {
    return [cleanText(`${title}\n\n${content.slice(0, MAX_CHARS * 3)}`)];
  }

  if (type === 'troubleshooting' || type === 'design' || type === 'collection') {
    const sections = content.split(/(?=^##\s+)/m).filter(s => s.trim().length > 50);
    if (sections.length > 1 && (type === 'troubleshooting' || sections.length <= 20)) {
      return sections.map(section => cleanText(`${title}\n\n${section.trim()}`));
    }
  } else if (type === 'faq') {
    const pairs = content.split(/(?=(?:^|\n)(?:Q:|###?\s+|(?:\d+\.\s+)?\*\*[^*]+\*\*\s*\??))/m)
      .filter(s => s.trim().length > 30);

    if (pairs.length > 1) return pairs.map(qa => cleanText(`${title} — FAQ\n\n${qa.trim()}`));
  }

  if (content.length <= MAX_CHARS * 1.5) return [cleanText(`${title}\n\n${content}`)];
  const chunks: string[] = [];
  // Split into paragraphs first, then group into chunks
  const paragraphs = content.split(/\n\n+/);
  let currentChunk = '';

  for (const para of paragraphs) {
    if ((currentChunk + '\n\n' + para).length > MAX_CHARS && currentChunk.length > 0) {
      // Save current chunk
      chunks.push(cleanText(`${title}\n\n${currentChunk.trim()}`));

      // Start new chunk with overlap (last portion of current)
      const overlap = currentChunk.slice(-OVERLAP_CHARS);
      currentChunk = overlap + '\n\n' + para;
    } else {
      currentChunk += (currentChunk ? '\n\n' : '') + para;
    }
  }

  // Don't forget the last chunk
  if (currentChunk.trim().length > 50) {
    chunks.push(cleanText(`${title}\n\n${currentChunk.trim()}`));
  }

  return chunks;
}

function cleanText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s+|\s+$/g, '')
    .slice(0, MAX_CHARS * 4); // Hard cap
}
