import { beforeEach, describe, expect, it } from 'vitest';
import { advance, asksForSecrets, LINES, loadStage, readGuess, resetStage, saveStage } from '../pageXiii';

beforeEach(() => resetStage());

describe('stage 1: asking whether the diary has secrets', () => {
  it.each([
    'Does this diary have any secrets?',
    'Do you have secrets?',
    'do you keep any secrets',
    'Are you hiding something?',
    'Is there anything hidden in these pages?',
    'Are there hidden pages?',
    'Any secrets?',
    'secrets?',
    'Tell me your secrets.',
    "What's your secret?",
    'What secrets do you keep?',
    'Have you got any secrets?',
    'Is there a secret message hidden in this diary?',
    'DOES THE DIARY HOLD A SECRET',
    '你有什么秘密吗？',
    '这本日记有没有隐藏的东西？',
  ])('recognises %j', (text) => {
    expect(asksForSecrets(text)).toBe(true);
  });

  it.each([
    'Hello diary',
    'Can you keep a secret?',
    'I have a secret.',
    'Let me tell you a secret: I love rain.',
    'My secret is safe with you',
    'Is there a secret to good pasta?',
    'Do you know the secret of happiness?',
    'Does Lin have any secrets?',
    'What is your keeper hiding?',
    'What does he keep hidden?',
    'Tell me about your keeper',
    '林有什么秘密吗？',
    '我有一个秘密',
    '',
  ])('ignores %j', (text) => {
    expect(asksForSecrets(text)).toBe(false);
  });
});

describe('stage 2: reading a guess', () => {
  it.each([
    'curious',
    'Curious',
    'CURIOUS!',
    '  curious.  ',
    'Is it curious?',
    'The first word is Curious.',
    'the answer is curious',
    "It's curious",
    'curiosity',
    'Your keeper is curious',
    'He is curious.',
    '“Curious”',
    '好奇',
    '答案是好奇心',
    '第一个词是 curious',
  ])('%j is the key', (text) => {
    expect(readGuess(text)).toBe('key');
  });

  it.each(['ambitious', 'Meticulous.', 'Is it ambitious?', '严谨'])('%j is one of the other words', (text) => {
    expect(readGuess(text)).toBe('other');
  });

  it.each(['Curious, ambitious, meticulous', 'curious and ambitious', '好奇、有野心、严谨'])('%j names more than one', (text) => {
    expect(readGuess(text)).toBe('all');
  });

  it.each([
    "I'm curious",
    'I am curious about you',
    'curious about your keeper',
    'What makes you curious?',
    'Tell me something curious',
    'not curious',
    '我很好奇',
    'hello',
    '',
  ])('%j is not a guess', (text) => {
    expect(readGuess(text)).toBe('none');
  });
});

describe('the puzzle state machine', () => {
  it('unlocks: secret question → clue → the first word → Page XIII', () => {
    const clue = advance('sealed', 'Does this diary have secrets?');
    expect(clue).toEqual({ kind: 'reply', text: LINES.clue, stage: 'clued' });
    expect(advance('clued', 'Curious')).toEqual({ kind: 'open', stage: 'opened' });
  });

  it('the word does nothing before the clue has been given', () => {
    expect(advance('sealed', 'curious')).toEqual({ kind: 'none' });
    expect(advance('sealed', 'ambitious')).toEqual({ kind: 'none' });
  });

  it('wrong words keep the lock shut without revealing the answer', () => {
    for (const guess of ['ambitious', 'meticulous', 'curious, ambitious, meticulous']) {
      const outcome = advance('clued', guess);
      expect(outcome.kind).toBe('reply');
      expect(outcome).toHaveProperty('stage', 'clued');
      if (outcome.kind === 'reply') expect(outcome.text.toLowerCase()).not.toContain('curious');
    }
  });

  it('ordinary conversation after the clue still reaches the diary', () => {
    for (const text of ["I'm curious, tell me more", 'What words describe your keeper?', 'hello']) {
      expect(advance('clued', text)).toEqual({ kind: 'none' });
    }
  });

  it('asking again repeats the clue, and after opening points back to the page', () => {
    expect(advance('clued', 'any secrets?')).toEqual({ kind: 'reply', text: LINES.clue, stage: 'clued' });
    expect(advance('opened', 'any secrets?')).toEqual({ kind: 'reply', text: LINES.alreadyOpened, stage: 'opened' });
  });

  it('a returning explorer can open the page again', () => {
    expect(advance('opened', 'curious')).toEqual({ kind: 'open', stage: 'opened' });
  });

  it('no fixed line gives away the solution', () => {
    for (const line of Object.values(LINES)) {
      expect(line.toLowerCase()).not.toMatch(/curious|ambitious|meticulous/);
    }
  });
});

describe('progress within a session', () => {
  it('starts sealed and remembers progress in sessionStorage', () => {
    expect(loadStage()).toBe('sealed');
    saveStage('clued');
    expect(sessionStorage.getItem('enchanted-diary:page-xiii')).toBe('clued');
    expect(loadStage()).toBe('clued');
    saveStage('opened');
    expect(loadStage()).toBe('opened');
  });

  it('ignores corrupted storage', () => {
    sessionStorage.setItem('enchanted-diary:page-xiii', 'unlocked-by-hacker');
    expect(loadStage()).toBe('sealed');
  });

  it('is kept out of the long-term conversation memory', () => {
    saveStage('opened');
    expect(localStorage.getItem('enchanted-diary:page-xiii')).toBeNull();
  });
});
