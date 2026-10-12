/**
 * Page XIII: the diary's hidden page.
 *
 * A three-stage puzzle that lives entirely on this device, outside the knowledge-grounded
 * pipeline. It is fixed diary lore, so none of its transitions call the server or Claude:
 *
 *   sealed ──(the writer asks whether the diary has secrets)──▶ clued
 *   clued ──(the writer gives the first of the keeper's three words)──▶ opened
 *   opened ──(the word again)──▶ opened (the page opens again)
 *
 * The three words themselves live in the keeper's knowledge base, so a visitor finds them
 * through ordinary, grounded conversation. Progress lasts for the visitor's browser session.
 */

export type PuzzleStage = 'sealed' | 'clued' | 'opened';

export type PuzzleOutcome =
  /** Not part of the puzzle: the message goes to the diary as usual. */
  | { kind: 'none' }
  /** A fixed line the diary writes back without asking anyone. */
  | { kind: 'reply'; text: string; stage: PuzzleStage }
  /** The lock turns: show Page XIII. */
  | { kind: 'open'; stage: PuzzleStage };

export const LINES = {
  clue: 'Three words describe my keeper. Only the first can unlock what lies beneath these pages.',
  alreadyOpened: 'You have already looked beneath these pages. Write the word again, and the thirteenth page will open.',
  wrongKey: 'That word belongs to my keeper, but it does not turn the lock. Only the first can.',
  allThree: 'So you have found all three. But a lock takes only one key.',
} as const;

const STORAGE_KEY = 'enchanted-diary:page-xiii';
let fallbackStage: PuzzleStage = 'sealed';

export function loadStage(): PuzzleStage {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored === 'clued' || stored === 'opened') return stored;
    if (stored === null) return fallbackStage;
    return 'sealed';
  } catch {
    return fallbackStage;
  }
}

export function saveStage(stage: PuzzleStage) {
  fallbackStage = stage;
  try {
    sessionStorage.setItem(STORAGE_KEY, stage);
  } catch {
    // Private mode: progress lasts until the page is reloaded.
  }
}

/** Test hook: forget all progress. */
export function resetStage() {
  fallbackStage = 'sealed';
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

// ---------- Stage 1: is the writer asking whether the diary keeps secrets? ----------

const SUBJECT = String.raw`(?:you|this diary|the diary|this book|the book|these pages|the pages|this page)`;
const SECRET = String.raw`(?:secrets?|mysteries|mystery|hidden|easter eggs?)`;

const ASKS_ABOUT_SECRETS: RegExp[] = [
  // "do you have any secrets", "does this diary hold a secret", "do you keep secrets"
  new RegExp(String.raw`\b(?:do|does|did|can|could|would|will)\s+${SUBJECT}\s+(?:\w+\s+){0,2}(?:have|hold|keep|carry|contain|conceal|guard)\s+(?:\w+\s+){0,3}${SECRET}`),
  // "have you got any secrets"
  new RegExp(String.raw`\b(?:have|has)\s+${SUBJECT}\s+(?:\w+\s+){0,2}${SECRET}`),
  // "are you hiding something", "is this diary hiding anything", "do you hide anything"
  new RegExp(String.raw`\b(?:do|does|did|are|is|were)\s+${SUBJECT}\s+(?:\w+\s+){0,2}(?:hid(?:e|es|ing|den)|conceal(?:ing)?)\b`),
  // "is there a secret here", "are there hidden pages"
  new RegExp(String.raw`\b(?:is|are)\s+there\s+(?:\w+\s+){0,3}${SECRET}`),
  // "tell me your secrets", "what are your deepest secrets", "the diary's secret"
  new RegExp(String.raw`\b(?:your|these pages'?|this diary'?s|the diary'?s)\s+(?:\w+\s+)?secrets?\b`),
  // "what secrets do you keep", "any secrets in these pages"
  new RegExp(String.raw`\bsecrets?\b.*\b(?:you|diary|pages?|here|inside)\b`),
  // "secrets?", "any secrets?", "tell me a secret"
  /^(?:(?:any|got any|have any|tell me|show me)\s+)?(?:a\s+|your\s+|the\s+)?(?:secrets?|hidden pages?|easter eggs?|mysteries)$/,
];

/** Not about the diary itself: the keeper's private life, or the writer's own secrets. */
const NOT_ABOUT_THE_DIARY: RegExp[] = [
  /\b(?:lin|zishu|keeper|keepers|he|him|his|she|her|hers|they|them|their)\b/,
  /\bkeep (?:a|my|this|our|the|that) secrets?\b/,
  /\b(?:tell|told|telling) you\b/,
  /\b(?:i have|i had|i got|ive got|ive|im keeping) (?:a |one |some )?secrets?\b/,
  /\b(?:my|our) secrets?\b/,
  /\bsecrets? (?:to|for|about|behind (?!these|this|the pages))\b/,
  /\bsecrets? of (?!(?:you|this|these|the diary|the pages|the book))/,
];

const ZH_SECRET = /(秘密|隐藏|彩蛋|藏着|藏了|暗藏)/;
const ZH_ABOUT_DIARY = /(你|日记|这本书|这里|书页|这一页)/;
const ZH_ASKING = /(吗|么|嘛|呢|？|\?|有没有|什么|告诉我|给我看|让我看)/;
const ZH_NOT_ABOUT_THE_DIARY = /(林|主人|他|她|我的秘密|我有|告诉你|跟你说|保守)/;

const asksQuestion = (raw: string, text: string) =>
  /[?？]/.test(raw) ||
  /^(?:do|does|did|can|could|would|will|is|are|have|has|any|got|what|whats|which|tell|show|reveal|share|where|so)\b/.test(text);

function normalise(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/'/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function asksForSecrets(raw: string): boolean {
  if (ZH_SECRET.test(raw)) {
    return ZH_ABOUT_DIARY.test(raw) && ZH_ASKING.test(raw) && !ZH_NOT_ABOUT_THE_DIARY.test(raw);
  }
  const text = normalise(raw);
  if (!text || text.split(' ').length > 18) return false;
  if (!asksQuestion(raw, text) && !/^(?:secrets?|hidden pages?|easter eggs?|mysteries)$/.test(text)) return false;
  if (NOT_ABOUT_THE_DIARY.some((p) => p.test(text))) return false;
  return ASKS_ABOUT_SECRETS.some((p) => p.test(text));
}

// ---------- Stage 2: did the writer give a key? ----------

/** Words allowed around a guess ("the first word is …", "is it …?", "he is …"). */
const FILLER = new Set(
  `the a an is it its word words first one key keyword password answer unlock unlocks open opens
   i think guess say maybe perhaps then so ok okay well hmm um oh ah must be could would was that this
   let lets me please try trying with using by of to and your keeper keepers lin he his hes describe describes
   called named simply just yes`.split(/\s+/),
);

const KEY = new Set(['curious', 'curiosity']);
const OTHER_WORDS = new Set(['ambitious', 'ambition', 'meticulous', 'meticulousness']);

const ZH_FILLER = /(第一个|第一|答案|钥匙|单词|词语|词|我猜|我觉得|我想|应该|大概|也许|就是|是|吧|呢|啊|呀|他|主人|开启|打开|解锁|的|一个|和)/g;
const ZH_KEY = new Set(['好奇', '好奇心']);
const ZH_OTHER = /^(有野心|野心勃勃|野心|雄心|上进|严谨|一丝不苟|细致|细心|缜密)+$/;

type Guess = 'key' | 'other' | 'all' | 'none';

export function readGuess(raw: string): Guess {
  if (/\p{Script=Han}/u.test(raw)) {
    const rest = raw.toLowerCase().replace(ZH_FILLER, '').replace(/[\s\p{P}]/gu, '');
    if (ZH_KEY.has(rest)) return 'key';
    if (/^好奇心?/.test(rest) && ZH_OTHER.test(rest.replace(/^好奇心?/, ''))) return 'all';
    if (ZH_OTHER.test(rest)) return 'other';
    if (!/^[a-z]+$/.test(rest)) return 'none';
    raw = rest;
  }
  const words = normalise(raw).split(' ').filter(Boolean);
  if (!words.length || words.length > 12) return 'none';
  const meaningful = words.filter((w) => !FILLER.has(w));
  if (!meaningful.length || !meaningful.every((w) => KEY.has(w) || OTHER_WORDS.has(w))) return 'none';
  const hasKey = meaningful.some((w) => KEY.has(w));
  const hasOther = meaningful.some((w) => OTHER_WORDS.has(w));
  if (hasKey && hasOther) return 'all';
  return hasKey ? 'key' : 'other';
}

// ---------- The state machine ----------

/**
 * Decides what a message means for the puzzle, given the visitor's progress. Deterministic:
 * the same stage and message always lead to the same outcome.
 */
export function advance(stage: PuzzleStage, message: string): PuzzleOutcome {
  const text = message.trim();
  if (!text) return { kind: 'none' };

  if (stage !== 'sealed') {
    const guess = readGuess(text);
    if (guess === 'key') return { kind: 'open', stage: 'opened' };
    if (guess === 'other') return { kind: 'reply', text: LINES.wrongKey, stage };
    if (guess === 'all') return { kind: 'reply', text: LINES.allThree, stage };
  }

  if (asksForSecrets(text)) {
    if (stage === 'opened') return { kind: 'reply', text: LINES.alreadyOpened, stage };
    return { kind: 'reply', text: LINES.clue, stage: 'clued' };
  }

  return { kind: 'none' };
}
