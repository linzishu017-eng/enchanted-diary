import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** One retrievable passage of the keeper's knowledge base. */
export interface KnowledgeChunk {
  /** Stable within one server run, e.g. "K3". Claude cites these. */
  id: string;
  /** File the passage came from, relative to the knowledge directory. */
  source: string;
  /** Heading path, e.g. "Education › University". */
  title: string;
  text: string;
  /**
   * "fact": something true about the keeper. "lore": the diary's own fictional legend (files under
   * a top-level `lore/` folder), which may colour a reply but never states a fact about the keeper.
   */
  kind: 'fact' | 'lore';
}

export interface KnowledgeBase {
  readonly chunks: readonly KnowledgeChunk[];
  /** Heading paths of the fact passages: a table of contents of what the diary can answer. */
  readonly topics: readonly string[];
  /** Passages relevant to `query`, best first. Small knowledge bases are returned whole, in file order. */
  retrieve(query: string, limits?: { maxChunks?: number; maxChars?: number }): KnowledgeChunk[];
}

export interface KnowledgeFile {
  path: string;
  content: string;
}

const MAX_CHUNK_CHARS = 1500;
const DEFAULT_MAX_CHUNKS = 8;
const DEFAULT_MAX_CHARS = 6000;
/** Up to this size the whole knowledge base goes into the prompt (about 3,000 tokens), so retrieval cannot miss anything. */
const WHOLE_KNOWLEDGE_CHARS = 12_000;

/** Files the loader skips: the instructions for editing, and templates such as "_template.md". */
function isKnowledgeFile(name: string): boolean {
  return /\.(md|txt)$/i.test(name) && !name.startsWith('_') && !name.startsWith('.') && name.toLowerCase() !== 'readme.md';
}

/** Reads every .md/.txt file under `dir` (recursively). A missing directory is an empty knowledge base. */
export function readKnowledgeDir(dir: string): KnowledgeFile[] {
  const files: KnowledgeFile[] = [];
  const walk = (relative: string) => {
    let names: string[];
    try {
      names = readdirSync(join(dir, relative)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const path = relative ? `${relative}/${name}` : name;
      const full = join(dir, path);
      if (statSync(full).isDirectory()) {
        if (!name.startsWith('_') && !name.startsWith('.')) walk(path);
      } else if (isKnowledgeFile(name)) {
        files.push({ path, content: readFileSync(full, 'utf8') });
      }
    }
  };
  walk('');
  return files;
}

const LORE_DIR = /^lore\//i;
const HORIZONTAL_RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

/** Splits files into passages at Markdown headings; long sections are split at paragraph breaks. */
export function chunkKnowledge(files: KnowledgeFile[]): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];
  for (const file of files) {
    const kind = LORE_DIR.test(file.path) ? 'lore' : 'fact';
    const content = file.content.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n');
    const headings: string[] = [];
    let body: string[] = [];

    const flush = () => {
      const text = body.join('\n').trim();
      body = [];
      if (!text) return;
      const title = headings.filter(Boolean).join(' › ') || file.path.replace(/\.(md|txt)$/i, '');
      for (const piece of splitLong(text)) {
        chunks.push({ id: `K${chunks.length + 1}`, source: file.path, title, text: piece, kind });
      }
    };

    for (const line of content.split('\n')) {
      const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading) {
        flush();
        const level = heading[1].length;
        headings.length = level;
        headings[level - 1] = heading[2];
      } else if (!HORIZONTAL_RULE.test(line)) {
        body.push(line);
      }
    }
    flush();
  }
  return chunks;
}

function splitLong(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];
  const pieces: string[] = [];
  let current = '';
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (current && current.length + paragraph.length + 2 > MAX_CHUNK_CHARS) {
      pieces.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
    while (current.length > MAX_CHUNK_CHARS) {
      pieces.push(current.slice(0, MAX_CHUNK_CHARS));
      current = current.slice(MAX_CHUNK_CHARS);
    }
  }
  if (current.trim()) pieces.push(current);
  return pieces;
}

const STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have he her hers him his how i if in into is it its ' +
    'me my of on or our she so than that the their them then there these they this to was we were what when where which who whom ' +
    'why will with would you your yours about tell know any some'
  ).split(' '),
);

const CJK = /[㐀-鿿豈-﫿]/;

/**
 * Tokens for lexical matching. Latin-script words are lower-cased, with stopwords and a plural
 * "s" removed; CJK text (which has no spaces) becomes single characters plus character bigrams.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const normalized = text.normalize('NFKC').toLowerCase();
  for (const run of normalized.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (CJK.test(run)) {
      const chars = [...run].filter((char) => CJK.test(char));
      for (let i = 0; i < chars.length; i++) {
        tokens.push(chars[i]);
        if (i + 1 < chars.length) tokens.push(chars[i] + chars[i + 1]);
      }
      // Latin letters or digits mixed into a CJK run (e.g. "2019年") still count.
      for (const latin of run.match(/[a-z0-9]+/g) ?? []) tokens.push(latin);
      continue;
    }
    if (run.length < 2 || STOPWORDS.has(run)) continue;
    tokens.push(run.length > 3 && run.endsWith('s') && !run.endsWith('ss') ? run.slice(0, -1) : run);
  }
  return tokens;
}

/** BM25 over the passages, with each heading counted twice so titles weigh more. */
export function createKnowledgeBase(chunks: KnowledgeChunk[]): KnowledgeBase {
  const docs = chunks.map((chunk) => {
    const tokens = [...tokenize(chunk.title), ...tokenize(chunk.title), ...tokenize(chunk.text)];
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    return { chunk, counts, length: tokens.length };
  });
  const documentFrequency = new Map<string, number>();
  for (const doc of docs) for (const token of doc.counts.keys()) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  const averageLength = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(docs.length, 1);
  const totalChars = chunks.reduce((sum, chunk) => sum + chunk.text.length + chunk.title.length, 0);

  const topics = [...new Set(chunks.filter((chunk) => chunk.kind === 'fact').map((chunk) => chunk.title))];

  return {
    chunks,
    topics,
    retrieve(query, { maxChunks = DEFAULT_MAX_CHUNKS, maxChars = DEFAULT_MAX_CHARS } = {}) {
      if (chunks.length === 0) return [];
      // A small knowledge base fits in one prompt: no passage can be missed by retrieval.
      if (totalChars <= WHOLE_KNOWLEDGE_CHARS) return [...chunks];

      const terms = [...new Set(tokenize(query))];
      const k1 = 1.2;
      const b = 0.75;
      const scored = docs
        .map((doc) => {
          let score = 0;
          for (const term of terms) {
            const tf = doc.counts.get(term);
            if (!tf) continue;
            const df = documentFrequency.get(term) ?? 0;
            const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
            score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / averageLength)));
          }
          return { chunk: doc.chunk, score };
        })
        .filter((entry) => entry.score > 0)
        .sort((x, y) => y.score - x.score);

      const picked: KnowledgeChunk[] = [];
      let used = 0;
      for (const { chunk } of scored) {
        if (picked.length >= maxChunks) break;
        const size = chunk.text.length + chunk.title.length;
        if (picked.length > 0 && used + size > maxChars) continue;
        picked.push(chunk);
        used += size;
      }
      return picked;
    },
  };
}

export function loadKnowledgeBase(dir: string): KnowledgeBase {
  return createKnowledgeBase(chunkKnowledge(readKnowledgeDir(dir)));
}
