// These tests run the real @anthropic-ai/sdk against a MOCK Anthropic API on localhost.
// They verify request shapes, streaming, parsing and error handling — not model quality.
// No real Anthropic API call is made here.
import Anthropic from '@anthropic-ai/sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppDependencies } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  CASUAL_INSTRUCTIONS,
  COMPOSE_INSTRUCTIONS,
  createClaudeOracle,
  DIARY_NAME,
  ROUTER_INSTRUCTIONS,
  routerInstructions,
  toMessages,
  VERIFY_INSTRUCTIONS,
} from '../src/services/diary.js';
import { deflection } from '../src/services/grounding.js';
import { createClaudeRecognizer, normalizeRecognizedText } from '../src/services/handwriting.js';
import { chunkKnowledge, createKnowledgeBase, loadKnowledgeBase, type KnowledgeBase } from '../src/services/knowledge.js';
import { startMockAnthropic } from './support/mock-anthropic.js';

let mock: Awaited<ReturnType<typeof startMockAnthropic>>;
beforeAll(async () => {
  mock = await startMockAnthropic();
});
afterAll(() => mock.close());
beforeEach(() => {
  mock.requests.length = 0;
  mock.state.scenario = { kind: 'ok' };
  mock.state.ocr = { text: 'Hello diary', unclear: false };
  mock.state.ocrByModel = {};
  mock.state.route = { kind: 'casual', search: '' };
  mock.state.compose = { answerable: false, reply: 'That page is sealed.', citations: [] };
  mock.state.verify = { supported: true, unsupported: [] };
  mock.state.composeQueue = [];
  mock.state.verifyQueue = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const EMPTY = createKnowledgeBase([]);
/** An invented persona (see test/fixtures/knowledge); never real personal data. */
const WREN = loadKnowledgeBase(new URL('./fixtures/knowledge/', import.meta.url).pathname);

function server(timeoutMs = 5_000, knowledge: KnowledgeBase = EMPTY, fallbackModel?: string) {
  const client = new Anthropic({ apiKey: 'sk-ant-test-not-real', baseURL: mock.url, timeout: timeoutMs, maxRetries: 0 });
  const config: AppDependencies['config'] = {
    allowedOrigins: [],
    production: false,
    rateLimitPerMinute: 1000,
    dailyLimitPerIp: 1000,
    dailyLimitTotal: 1000,
    maxConcurrentRequests: 100,
    maxImageBytes: 1_500_000,
    anthropicTimeoutMs: timeoutMs,
  };
  return createApp({
    config,
    oracle: createClaudeOracle({ client, model: 'claude-haiku-5-5', maxTokens: 1024, effort: 'low', knowledge }),
    recognizer: createClaudeRecognizer({ client, model: 'claude-haiku-5-5', fallbackModel, maxTokens: 1024, effort: 'low' }),
  });
}

function png() {
  const buf = Buffer.alloc(64);
  buf.writeUInt32BE(0x89504e47, 0);
  buf.write('IHDR', 12);
  buf.writeUInt32BE(320, 16);
  buf.writeUInt32BE(120, 20);
  return buf.toString('base64');
}

const ndjson = (text: string) => text.trim().split('\n').map((line) => JSON.parse(line));

describe('handwriting recognition via Claude (mock API)', () => {
  it('sends the image with transcription instructions and structured output', async () => {
    mock.state.ocr = { text: '我今天很想你', unclear: false };
    const res = await request(server()).post('/api/recognize').send({ image: `data:image/png;base64,${png()}` });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ text: '我今天很想你', unclear: false });

    const { body, headers } = mock.requests[0];
    expect(headers['x-api-key']).toBe('sk-ant-test-not-real');
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(1024);
    expect(body.output_config.effort).toBe('low');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.system).toContain('Do not translate');
    expect(body.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: png() },
    });
  });

  it.each([
    [{ kind: 'refusal' } as const, 422, 'recognition_failed'],
    [{ kind: 'status', status: 401, type: 'authentication_error' } as const, 502, 'ai_misconfigured'],
    [{ kind: 'status', status: 429, type: 'rate_limit_error' } as const, 503, 'ai_busy'],
    [{ kind: 'status', status: 529, type: 'overloaded_error' } as const, 503, 'ai_busy'],
  ])('maps %o to a safe client error', async (scenario, status, code) => {
    mock.state.scenario = scenario;
    const res = await request(server()).post('/api/recognize').send({ image: png() });
    expect(res.status).toBe(status);
    expect(res.body.error).toBe(code);
    expect(JSON.stringify(res.body)).not.toContain('sk-ant');
  });

  it('has an unsure reading re-read by the stronger model, and uses its answer', async () => {
    mock.state.ocrByModel = {
      'claude-haiku-5-5': { text: 'l', unclear: true },
      'claude-sonnet-5-5': { text: 'hello', unclear: false },
    };
    const res = await request(server(5_000, EMPTY, 'claude-sonnet-5-5')).post('/api/recognize').send({ image: png() });
    expect(res.body).toEqual({ text: 'hello', unclear: false });
    expect(mock.requests.map((r) => r.body.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
  });

  it('does not re-read a confident reading', async () => {
    const res = await request(server(5_000, EMPTY, 'claude-sonnet-5-5')).post('/api/recognize').send({ image: png() });
    expect(res.body).toEqual({ text: 'Hello diary', unclear: false });
    expect(mock.requests).toHaveLength(1);
  });

  it('keeps the first reading when the re-read finds nothing', async () => {
    mock.state.ocrByModel = {
      'claude-haiku-5-5': { text: 'Hella diery', unclear: true },
      'claude-sonnet-5-5': { text: '', unclear: true },
    };
    const res = await request(server(5_000, EMPTY, 'claude-sonnet-5-5')).post('/api/recognize').send({ image: png() });
    expect(res.body).toEqual({ text: 'Hella diery', unclear: true });
  });

  it('times out instead of hanging when the API does not answer', async () => {
    mock.state.scenario = { kind: 'hang' };
    const res = await request(server(500)).post('/api/recognize').send({ image: png() });
    expect(res.status).toBe(504);
    expect(res.body.error).toBe('ai_timeout');
  });
});

describe('streamed replies via Claude (mock API)', () => {
  it('streams text deltas and sends the persona, history and cost caps', async () => {
    const res = await request(server())
      .post('/api/reply')
      .send({
        message: 'Do you remember me?',
        history: [
          { role: 'diary', text: 'A greeting written before the writer arrived.' },
          { role: 'writer', text: 'My name is Ana.' },
          { role: 'diary', text: 'A fine name.' },
        ],
      });

    const events = ndjson(res.text);
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(3);
    expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe(
      'I read "Do you remember me?". I remember 2 earlier pages.',
    );

    const [routing, streamed] = mock.requests.map((r) => r.body);
    expect(routing.system).toBe(ROUTER_INSTRUCTIONS);
    expect(routing.output_config.format.type).toBe('json_schema');
    expect(routing.messages[0].content).toContain('<latest>Do you remember me?</latest>');
    expect(routing.messages[0].content).toContain('<writer>My name is Ana.</writer>');

    const body = streamed;
    expect(body.stream).toBe(true);
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(1024);
    expect(body.system).toContain('enchanted diary');
    expect(body.system).toContain('Never state or guess anything about them');
    expect(body.messages).toEqual([
      { role: 'user', content: 'My name is Ana.' },
      { role: 'assistant', content: 'A fine name.' },
      { role: 'user', content: 'Do you remember me?' },
    ]);
  });

  it('keeps the partial reply and reports an error when the stream is cut off', async () => {
    mock.state.scenario = { kind: 'drop_mid_stream' };
    const events = ndjson((await request(server()).post('/api/reply').send({ message: 'hello' })).text);
    expect(events.slice(0, 2).every((e) => e.type === 'delta')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'error' });
  });

  it('reports a refusal after any partial text', async () => {
    mock.state.scenario = { kind: 'refusal' };
    const events = ndjson((await request(server()).post('/api/reply').send({ message: 'hello' })).text);
    expect(events.at(-1)).toEqual({ type: 'error', code: 'reply_refused', message: 'The diary will not answer that.' });
  });

  it('trails off with an ellipsis when the reply hits the token cap', async () => {
    mock.state.scenario = { kind: 'max_tokens' };
    const events = ndjson((await request(server()).post('/api/reply').send({ message: 'hello' })).text);
    expect(events.at(-2)).toEqual({ type: 'delta', text: '…' });
    expect(events.at(-1)).toEqual({ type: 'done' });
  });

  it('turns API errors into a coded stream error', async () => {
    mock.state.scenario = { kind: 'status', status: 401, type: 'authentication_error' };
    const events = ndjson((await request(server()).post('/api/reply').send({ message: 'hello' })).text);
    expect(events).toEqual([{ type: 'error', code: 'ai_misconfigured', message: 'The diary is not configured correctly.' }]);
  });
});

const replyOf = async (app: ReturnType<typeof server>, message: string) => {
  const events = ndjson((await request(app).post('/api/reply').send({ message })).text);
  expect(events.at(-1)).toEqual({ type: 'done' });
  return events
    .filter((e) => e.type === 'delta')
    .map((e) => e.text)
    .join('');
};
const isDeflection = (text: string, message: string) =>
  Array.from({ length: 5 }, (_, i) => deflection(message, i)).includes(text);

describe('grounded answers about the keeper (mock API)', () => {
  it('skips the routing call for plain greetings and thanks', async () => {
    await replyOf(server(), 'Hello diary!');
    await replyOf(server(), '谢谢你！');
    expect(mock.requests.map((r) => Boolean(r.body.stream))).toEqual([true, true]);
  });

  it('refuses mysteriously, without asking Claude to compose, when the knowledge base is empty', async () => {
    mock.state.route = { kind: 'personal', search: 'education university' };
    const text = await replyOf(server(), 'Where did you study?');
    expect(isDeflection(text, 'Where did you study?')).toBe(true);
    expect(mock.requests).toHaveLength(1);
  });

  it('answers in Chinese with a Chinese refusal when nothing is known', async () => {
    mock.state.route = { kind: 'personal', search: 'siblings 兄弟姐妹' };
    const text = await replyOf(server(), '你有兄弟姐妹吗？');
    expect(text).toMatch(/[\u4e00-\u9fff]/);
    expect(isDeflection(text, '你有兄弟姐妹吗？')).toBe(true);
  });

  it('answers from cited memories once the quotes and the verifier agree', async () => {
    mock.state.route = { kind: 'personal', search: 'education study university' };
    mock.state.compose = {
      answerable: true,
      reply: 'My keeper studied marine biology at Harbourside College.',
      citations: [{ id: 'K2', quote: 'studied marine biology at Harbourside College' }],
    };
    const text = await replyOf(server(5_000, WREN), 'Where did you study?');
    expect(text).toBe('My keeper studied marine biology at Harbourside College.');

    const [, compose, verify] = mock.requests.map((r) => r.body);
    expect(compose.system).toContain(COMPOSE_INSTRUCTIONS);
    expect(compose.system).toContain('<memory id="K2" kind="fact" title="About Wren Ashdown › Education">');
    expect(compose.system).not.toContain('TEST FIXTURE'); // HTML comments are not knowledge
    expect(compose.messages.at(-1)).toEqual({ role: 'user', content: 'Where did you study?' });
    expect(verify.system).toBe(VERIFY_INSTRUCTIONS);
    // The verifier judges against every memory the composer saw, with the question for context.
    expect(verify.messages[0].content).toMatch(/^<question>Where did you study\?<\/question>\n<memories>/);
    expect(verify.messages[0].content).toContain('<memory id="K2"');
    expect(verify.messages[0].content).toContain('<memory id="K3"');
    expect(verify.messages[0].content).toContain('<reply>My keeper studied marine biology');
  });

  it('accepts a paraphrase in another language when its quote comes from the memory', async () => {
    mock.state.route = { kind: 'personal', search: 'interests hobbies 爱好' };
    mock.state.compose = {
      answerable: true,
      reply: '啊，我的主人总爱在夜里游泳，还喜欢收集旧地图。',
      citations: [{ id: 'K4', quote: 'Wren enjoys night swimming and collecting old maps.' }],
    };
    expect(await replyOf(server(5_000, WREN), '你有什么爱好？')).toBe('啊，我的主人总爱在夜里游泳，还喜欢收集旧地图。');
    expect(mock.requests).toHaveLength(3);
  });

  it('tells the composer and the verifier that paraphrase is welcome but new facts are not', () => {
    expect(COMPOSE_INSTRUCTIONS).toMatch(/paraphrase/);
    expect(COMPOSE_INSTRUCTIONS).toMatch(/Do not add new facts/);
    expect(VERIFY_INSTRUCTIONS).toMatch(/Judge meaning, not wording/);
    expect(VERIFY_INSTRUCTIONS).toMatch(/kind="lore".*support nothing about the keeper/);
  });

  it('labels lore as fiction for the composer, and gives it to casual turns as the diary legend', async () => {
    const withLore = createKnowledgeBase(
      chunkKnowledge([
        { path: 'me.md', content: '# Me\nWren enjoys night swimming.' },
        { path: 'lore/legend.md', content: '# Legend\n## Sealed pages\nSome pages hold secrets.' },
      ]),
    );
    mock.state.route = { kind: 'personal', search: 'secrets' };
    await replyOf(server(5_000, withLore), 'What secrets do you keep?');
    expect(mock.requests[1].body.system).toContain('<memory id="K2" kind="lore" title="Legend › Sealed pages">');

    mock.requests.length = 0;
    await replyOf(server(5_000, withLore), 'Hello diary!');
    const casual = mock.requests[0].body.system as string;
    expect(casual).toContain('<legend>\n<passage title="Legend › Sealed pages">\nSome pages hold secrets.');
    expect(casual).not.toContain('night swimming'); // facts never reach the casual turn
    mock.requests.length = 0;
    await replyOf(server(5_000, WREN), 'Hello diary!');
    expect(mock.requests[0].body.system).toBe(CASUAL_INSTRUCTIONS);
  });

  it.each([
    ['a quote that is not in the memory', [{ id: 'K2', quote: 'studied astronomy at Oxford' }]],
    ['a memory that was never shown', [{ id: 'K99', quote: 'Harbourside College' }]],
    ['no citations at all', []],
  ])('refuses instead of answering with %s', async (_label, citations) => {
    mock.state.route = { kind: 'personal', search: 'education' };
    mock.state.compose = { answerable: true, reply: 'My keeper studied astronomy at Oxford.', citations };
    const text = await replyOf(server(5_000, WREN), 'Where did you study?');
    expect(isDeflection(text, 'Where did you study?')).toBe(true);
    // One rewrite is asked for, it fails the same check, and the verifier is never asked.
    const [, first, rewrite] = mock.requests.map((r) => r.body);
    expect(mock.requests).toHaveLength(3);
    expect(first.system).not.toContain('Your previous draft was rejected');
    expect(rewrite.system).toContain('Your previous draft was rejected');
  });

  it('refuses when the verifier finds an unsupported claim', async () => {
    mock.state.route = { kind: 'personal', search: 'education' };
    mock.state.compose = {
      answerable: true,
      reply: 'My keeper studied marine biology at Harbourside College, top of the class.',
      citations: [{ id: 'K2', quote: 'Harbourside College' }],
    };
    mock.state.verify = { supported: false, unsupported: ['top of the class'] };
    const text = await replyOf(server(5_000, WREN), 'Where did you study?');
    expect(isDeflection(text, 'Where did you study?')).toBe(true);
    expect(text).not.toContain('Harbourside');
  });

  it('lets a sealed-page reply through once the verifier confirms it states nothing', async () => {
    mock.state.route = { kind: 'personal', search: 'food favourite' };
    mock.state.compose = { answerable: false, reply: 'That page is smudged beyond reading.', citations: [] };
    expect(await replyOf(server(5_000, WREN), 'What is your favourite food?')).toBe('That page is smudged beyond reading.');
    expect(mock.requests).toHaveLength(3);
  });

  it('treats an unreadable routing decision as a question about the keeper', async () => {
    mock.state.scenario = { kind: 'max_tokens', only: 'structured' };
    const text = await replyOf(server(), 'Tell me something');
    expect(isDeflection(text, 'Tell me something')).toBe(true);
  });

  it('reports a refusal on the routing or grounding calls as a coded error', async () => {
    mock.state.scenario = { kind: 'refusal', only: 'structured' };
    const events = ndjson((await request(server(5_000, WREN)).post('/api/reply').send({ message: 'Where did you study?' })).text);
    expect(events).toEqual([{ type: 'error', code: 'reply_refused', message: 'The diary will not answer that.' }]);
  });
});

/** Lin's real knowledge base, as deployed. Only the facts already in it are used. */
const LIN = loadKnowledgeBase(new URL('../knowledge/', import.meta.url).pathname);
const asXml = (text: string) => text.replace(/&/g, '&amp;');
const CREATION = LIN.chunks.find((chunk) => chunk.title.endsWith('Why did you create Enchanted Diary?'))!;

describe('paraphrased questions about why the diary was made (regression)', () => {
  // "why lin do this diary" was refused although the knowledge base answers it. These phrasings
  // must all reach the same memory; nothing below matches on the wording of the question.
  const PARAPHRASES = [
    'why lin do this diary',
    'Why did Lin create this diary?',
    'Why Lin do this diary?',
    'Why did he make this?',
    'What inspired Lin to build Enchanted Diary?',
    "What's the purpose of this diary?",
  ];
  const ANSWER = 'My keeper was inspired by the magical diary in Harry Potter, and made me as an unconventional resume of sorts.';

  it('finds the memory that answers it in the deployed knowledge base', () => {
    expect(CREATION.kind).toBe('fact');
    expect(CREATION.text).toMatch(/inspired by the magical diary in Harry Potter/);
    // Small enough to be shown whole: every phrasing is composed with the answer in view.
    for (const message of PARAPHRASES) expect(LIN.retrieve(message)).toContainEqual(CREATION);
  });

  it('tells the router what the memories cover and that the diary\'s origin is about the keeper', () => {
    const system = routerInstructions(LIN);
    expect(system).toContain(ROUTER_INSTRUCTIONS);
    expect(system).toContain('<topics>');
    expect(system).toContain(asXml(CREATION.title));
    expect(system).not.toContain('Harry Potter'); // titles only, never the facts themselves
    expect(ROUTER_INSTRUCTIONS).toMatch(/who made the diary, why it was made, what inspired it, or what it is for are "personal"/);
    expect(ROUTER_INSTRUCTIONS).toMatch(/spelling and grammar mistakes/);
    expect(routerInstructions(EMPTY)).toBe(ROUTER_INSTRUCTIONS);
  });

  it('tells the composer and the verifier that the diary is the project its keeper made', () => {
    expect(COMPOSE_INSTRUCTIONS).toContain(`"This diary", "this", "you", and "these pages" mean you, the ${DIARY_NAME}`);
    expect(COMPOSE_INSTRUCTIONS).toMatch(/grammar mistakes, missing words, and indirect phrasing/);
    expect(VERIFY_INSTRUCTIONS).toContain(`The diary is the "${DIARY_NAME}" its keeper created`);
    expect(VERIFY_INSTRUCTIONS).toMatch(/question is given only as context; it supports nothing/);
  });

  it.each(PARAPHRASES)('answers %j from the knowledge base instead of refusing', async (message) => {
    mock.state.route = { kind: 'personal', search: 'create diary inspired purpose' };
    mock.state.compose = {
      answerable: true,
      reply: ANSWER,
      // Models often drop accents and shorten quotes; neither may sink a true answer.
      citations: [{ id: CREATION.id, quote: 'Lin was inspired by … Harry Potter. … almost like an unconventional resume.' }],
    };
    expect(await replyOf(server(5_000, LIN), message)).toBe(ANSWER);

    const [routing, compose, verify] = mock.requests.map((r) => r.body);
    expect(routing.system).toContain(asXml(CREATION.title));
    expect(compose.system).toContain(`<memory id="${CREATION.id}" kind="fact"`);
    expect(verify.messages[0].content).toContain(`<question>${message}</question>`);
    expect(verify.messages[0].content).toContain('inspired by the magical diary in Harry Potter');
  });

  it('rewrites a draft once when the verifier rejects one added detail, and shows only the checked rewrite', async () => {
    mock.state.route = { kind: 'personal', search: 'create diary' };
    mock.state.composeQueue = [
      {
        answerable: true,
        reply: 'My keeper made me one rainy night in 2024, inspired by the magical diary in Harry Potter.',
        citations: [{ id: CREATION.id, quote: 'inspired by the magical diary in Harry Potter' }],
      },
      { answerable: true, reply: ANSWER, citations: [{ id: CREATION.id, quote: 'inspired by the magical diary in Harry Potter' }] },
    ];
    mock.state.verifyQueue = [{ supported: false, unsupported: ['made one rainy night in 2024'] }];
    expect(await replyOf(server(5_000, LIN), 'why lin do this diary')).toBe(ANSWER);

    const bodies = mock.requests.map((r) => r.body);
    expect(bodies).toHaveLength(5); // route, compose, verify, rewrite, verify
    expect(bodies[3].system).toContain('- made one rainy night in 2024');
    expect(bodies[3].system).toContain('<rejected_draft>My keeper made me one rainy night in 2024');
    expect(bodies[4].messages[0].content).toContain(`<reply>${ANSWER}</reply>`);
  });

  it('still refuses when the rewrite also adds a fact the knowledge base does not hold', async () => {
    mock.state.route = { kind: 'personal', search: 'create diary' };
    mock.state.compose = {
      answerable: true,
      reply: 'My keeper made me for a class at Taylor\'s University.',
      citations: [{ id: CREATION.id, quote: 'inspired by the magical diary in Harry Potter' }],
    };
    mock.state.verify = { supported: false, unsupported: ['made for a class'] };
    const text = await replyOf(server(5_000, LIN), 'Why did he make this?');
    expect(isDeflection(text, 'Why did he make this?')).toBe(true);
    expect(mock.requests).toHaveLength(5); // never more than one rewrite
  });

  it('refuses a fact that is absent from the knowledge base, even after a rewrite', async () => {
    mock.state.route = { kind: 'personal', search: 'siblings brother sister' };
    mock.state.compose = {
      answerable: true,
      reply: 'My keeper has two sisters.',
      citations: [{ id: CREATION.id, quote: 'Lin has two sisters' }],
    };
    const text = await replyOf(server(5_000, LIN), 'does lin have sibling');
    expect(isDeflection(text, 'does lin have sibling')).toBe(true);
    expect(text).not.toMatch(/sister/);
  });
});

describe('helpers', () => {
  it('drops leading diary turns so the conversation starts with the writer', () => {
    expect(toMessages([{ role: 'diary', text: 'boo' }], 'hi')).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('normalizes recognized text', () => {
    expect(normalizeRecognizedText('  Dear   diary,\n\n  how are you? \n')).toBe('Dear diary,\nhow are you?');
  });

  it('loads cost-conscious defaults and clamps configuration', () => {
    const config = loadConfig({ REPLY_MAX_TOKENS: '999999', CLAUDE_EFFORT: 'turbo' });
    expect(config.replyModel).toBe('claude-haiku-5-5');
    expect(config.handwritingModel).toBe('claude-haiku-5-5');
    expect(config.replyMaxTokens).toBe(4096);
    expect(config.effort).toBe('low');
    expect(config.anthropicApiKey).toBeUndefined();
    expect(config.handwritingFallbackModel).toBe('claude-sonnet-5-5');
    expect(loadConfig({ CLAUDE_HANDWRITING_FALLBACK_MODEL: 'off' }).handwritingFallbackModel).toBeUndefined();
  });
});
