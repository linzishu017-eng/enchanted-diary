import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSmallTalk } from '../src/services/diary.js';
import { checkCitations, deflection, normalizeForMatch } from '../src/services/grounding.js';
import { chunkKnowledge, createKnowledgeBase, loadKnowledgeBase, readKnowledgeDir, tokenize } from '../src/services/knowledge.js';

describe('knowledge base files', () => {
  it('reads Markdown and text files, skipping the README, templates and hidden files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kb-'));
    writeFileSync(join(dir, 'README.md'), '# How to edit\nNot knowledge.');
    writeFileSync(join(dir, '_template.md'), '# Template\n[placeholder]');
    writeFileSync(join(dir, '.draft.md'), '# Draft');
    writeFileSync(join(dir, 'notes.json'), '{}');
    writeFileSync(join(dir, 'about.md'), '# About\nReal text.');
    mkdirSync(join(dir, 'projects'));
    writeFileSync(join(dir, 'projects', 'tidewatch.txt'), 'A rock-pool app.');
    expect(readKnowledgeDir(dir).map((file) => file.path)).toEqual(['about.md', 'projects/tidewatch.txt']);
  });

  it('treats a missing directory as an empty knowledge base', () => {
    expect(loadKnowledgeBase(join(tmpdir(), 'no-such-knowledge-dir')).chunks).toEqual([]);
  });

  it('splits at headings, keeps the heading path, and drops comments and empty sections', () => {
    const chunks = chunkKnowledge([
      {
        path: 'me.md',
        content: '<!-- editing notes -->\n# Me\n\n## Education\nStudied at A.\n\n### Thesis\nOn tides.\n\n## Empty\n\n',
      },
    ]);
    expect(chunks).toEqual([
      { id: 'K1', source: 'me.md', title: 'Me › Education', text: 'Studied at A.', kind: 'fact' },
      { id: 'K2', source: 'me.md', title: 'Me › Education › Thesis', text: 'On tides.', kind: 'fact' },
    ]);
  });

  it('marks passages from the lore folder as fiction, and drops horizontal rules', () => {
    const chunks = chunkKnowledge([
      { path: 'me.md', content: '# Me\nLoves maps.\n\n---\n' },
      { path: 'lore/legend.md', content: '# Legend\nSome pages are sealed.' },
    ]);
    expect(chunks.map(({ text, kind }) => ({ text, kind }))).toEqual([
      { text: 'Loves maps.', kind: 'fact' },
      { text: 'Some pages are sealed.', kind: 'lore' },
    ]);
  });

  it('splits very long sections into passages of bounded size', () => {
    const paragraph = 'word '.repeat(200).trim();
    const chunks = chunkKnowledge([{ path: 'long.md', content: `# Long\n${Array(6).fill(paragraph).join('\n\n')}` }]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 1500)).toBe(true);
  });
});

describe("the keeper's shipped knowledge base", () => {
  const kb = loadKnowledgeBase(new URL('../knowledge/', import.meta.url).pathname);

  it('loads the facts and the lore, but not the rules, templates or editing notes', () => {
    const sources = new Set(kb.chunks.map((chunk) => chunk.source));
    expect([...sources]).toEqual(['lin-personal-knowledge.md', 'lore/diary-lore.md']);
    expect(kb.chunks.filter((chunk) => chunk.source.startsWith('lore/')).every((chunk) => chunk.kind === 'lore')).toBe(true);
    expect(kb.chunks.filter((chunk) => chunk.source === 'lin-personal-knowledge.md').every((chunk) => chunk.kind === 'fact')).toBe(true);
    const all = kb.chunks.map((chunk) => `${chunk.title}\n${chunk.text}`).join('\n');
    expect(all).not.toMatch(/factual references|Knowledge Base Rules|---/);
    expect(all).toContain('Ferrari F12tdf');
  });

  it('is small enough to be shown whole, so no question depends on keyword matching', () => {
    expect(kb.retrieve('你来自哪里？')).toHaveLength(kb.chunks.length);
  });
});

describe('retrieval', () => {
  it('tokenizes English words and Chinese characters with bigrams', () => {
    expect(tokenize('Where did you study the Projects?')).toEqual(['study', 'project']);
    expect(tokenize('我在大学')).toEqual(['我', '我在', '在', '在大', '大', '大学', '学']);
  });

  it('returns a small knowledge base whole, so nothing can be missed', () => {
    const kb = createKnowledgeBase(chunkKnowledge([{ path: 'a.md', content: '# A\none\n# B\ntwo' }]));
    expect(kb.retrieve('unrelated words').map((chunk) => chunk.id)).toEqual(['K1', 'K2']);
  });

  it('ranks passages by relevance in a large knowledge base, in English and Chinese', () => {
    const filler = Array.from({ length: 40 }, (_, i) => `## Note ${i}\n${'Ordinary filler text about weather and gardens. '.repeat(8)}`);
    const kb = createKnowledgeBase(
      chunkKnowledge([
        {
          path: 'big.md',
          content: [
            '# Keeper',
            ...filler,
            '## Education\nStudied marine biology at Harbourside College.',
            '## 爱好\n喜欢夜泳和收集旧地图。',
          ].join('\n'),
        },
      ]),
    );
    expect(kb.retrieve('education university college study')[0].title).toBe('Keeper › Education');
    expect(kb.retrieve('你有什么爱好？')[0].title).toBe('Keeper › 爱好');
    expect(kb.retrieve('quantum spaceship')).toEqual([]);
    expect(kb.retrieve('weather', { maxChunks: 3 })).toHaveLength(3);
  });
});

describe('grounding checks', () => {
  const shown = chunkKnowledge([{ path: 'me.md', content: '# Education\nStudied marine biology at Harbourside College.' }]);

  it('accepts quotes that appear in the cited passage, ignoring case, spacing and punctuation', () => {
    expect(checkCitations([{ id: 'K1', quote: 'marine  biology at HARBOURSIDE college' }], shown)).toEqual({ ok: true });
    expect(normalizeForMatch('Ｈａｒｂｏｕｒｓｉｄｅ，College!')).toBe('harboursidecollege');
  });

  it('accepts a quote whose accents were dropped, or which was shortened with an ellipsis', () => {
    expect(normalizeForMatch('an unconventional Résumé')).toBe(normalizeForMatch('an unconventional resume'));
    expect(checkCitations([{ id: 'K1', quote: 'studied marine … Harbourside College' }], shown)).toEqual({ ok: true });
    expect(checkCitations([{ id: 'K1', quote: 'studied marine [...] Harbourside College' }], shown)).toEqual({ ok: true });
  });

  it('rejects missing citations, unknown passages, and invented quotes', () => {
    expect(checkCitations([], shown)).toEqual({ ok: false, reason: 'no_citations' });
    expect(checkCitations([{ id: 'K7', quote: 'Harbourside' }], shown)).toEqual({ ok: false, reason: 'unknown_passage' });
    expect(checkCitations([{ id: 'K1', quote: 'studied at Oxford' }], shown)).toEqual({ ok: false, reason: 'quote_not_found' });
    expect(checkCitations([{ id: 'K1', quote: '.' }], shown)).toEqual({ ok: false, reason: 'quote_not_found' });
    expect(checkCitations([{ id: 'K1', quote: 'marine biology … at Oxford' }], shown)).toEqual({ ok: false, reason: 'quote_not_found' });
    expect(checkCitations([{ id: 'K1', quote: '… x …' }], shown)).toEqual({ ok: false, reason: 'quote_not_found' });
  });

  it('deflects in the language of the question', () => {
    expect(deflection('How old are you?', 0)).toMatch(/^[A-Z]/);
    expect(deflection('你多大了？', 0)).toMatch(/[一-鿿]/);
  });

  it('recognises messages that are only greetings, thanks or farewells', () => {
    for (const message of ['hi', 'Hello diary!', 'thank you so much', 'Good night', '你好', '谢谢！', 'bye bye']) {
      expect(isSmallTalk(message), message).toBe(true);
    }
    for (const message of ['hi, where did you study?', 'thanks, what do you do?', '你好，你叫什么名字？', 'who are you']) {
      expect(isSmallTalk(message), message).toBe(false);
    }
  });
});
