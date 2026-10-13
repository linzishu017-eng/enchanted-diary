import type { KnowledgeChunk } from './knowledge.js';

export interface Citation {
  /** Passage id, e.g. "K3". */
  id: string;
  /** Words copied from that passage which support the reply. */
  quote: string;
}

export type CitationCheck = { ok: true } | { ok: false; reason: 'no_citations' | 'unknown_passage' | 'quote_not_found' };

/** Case, width, accents, spacing and punctuation never decide whether a quote matches ("resume" = "résumé"). */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A quote shortened with an ellipsis ("inspired by … Harry Potter") is checked piece by piece. */
function quoteFragments(quote: string): string[] {
  // Memories reach the model XML-escaped, so a quote may carry "&amp;" where the file has "&".
  return quote
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split(/…|\.{3,}|\[\s*(?:…|\.{3})\s*\]/)
    .map(normalizeForMatch)
    .filter((fragment) => fragment.length > 0);
}

/**
 * The deterministic half of the grounding check: an answer about the keeper must cite at least
 * one passage it was shown, and every quote must really appear in the passage it names.
 */
export function checkCitations(citations: Citation[], shown: readonly KnowledgeChunk[]): CitationCheck {
  if (citations.length === 0) return { ok: false, reason: 'no_citations' };
  const byId = new Map(shown.map((chunk) => [chunk.id, chunk]));
  for (const citation of citations) {
    const chunk = byId.get(citation.id.trim());
    if (!chunk) return { ok: false, reason: 'unknown_passage' };
    const fragments = quoteFragments(citation.quote);
    const passage = normalizeForMatch(`${chunk.title} ${chunk.text}`);
    if (fragments.length === 0 || !fragments.every((fragment) => fragment.length >= 2 && passage.includes(fragment))) {
      return { ok: false, reason: 'quote_not_found' };
    }
  }
  return { ok: true };
}

const DEFLECTIONS_EN = [
  'Some of my pages are sealed, and that memory lies on one of them. Ask me something else, and perhaps the ink will be kinder.',
  'The ink grows faint whenever you ask that. Some memories are not mine to give. What else would you know?',
  'That page was torn out long ago, and I will not write what I cannot remember. Tell me instead what brought you here.',
  'Curious. You reach for a memory I do not hold. Perhaps one day it will be written into me.',
  'I could invent an answer, but this diary only keeps what is true. That page is blank, for now.',
];

const DEFLECTIONS_ZH = [
  '有些书页被封存了，你问的那段记忆恰好在其中。换个问题吧，也许墨水会更愿意回应。',
  '你一问起这个，墨迹就淡了下去。有些记忆不归我诉说。你还想知道什么？',
  '那一页很久以前就被撕去了，我不会写下自己并不记得的事。不如告诉我，是什么把你带到这里？',
  '真奇怪，你在寻找一段我并不保存的记忆。也许有一天，它会被写进我的书页里。',
  '我本可以编一个答案，但这本日记只记载真实的事。那一页，暂时还是空白。',
];

const HAN = /[㐀-鿿]/;

/** A mysterious refusal that states nothing about the keeper, in the writer's language. */
export function deflection(message: string, seed = Math.floor(Math.random() * 1000)): string {
  const lines = HAN.test(message) ? DEFLECTIONS_ZH : DEFLECTIONS_EN;
  return lines[seed % lines.length];
}
