// These tests run the real @anthropic-ai/sdk against a MOCK Anthropic API on localhost.
// They verify request shapes, streaming, parsing and error handling — not model quality.
// No real Anthropic API call is made here.
import Anthropic from '@anthropic-ai/sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppDependencies } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createClaudeOracle, toMessages } from '../src/services/diary.js';
import { createClaudeRecognizer, normalizeRecognizedText } from '../src/services/handwriting.js';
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
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

function server(timeoutMs = 5_000) {
  const client = new Anthropic({ apiKey: 'sk-ant-test-not-real', baseURL: mock.url, timeout: timeoutMs, maxRetries: 0 });
  const config: AppDependencies['config'] = {
    allowedOrigins: [],
    production: false,
    rateLimitPerMinute: 1000,
    dailyLimitPerIp: 1000,
    dailyLimitTotal: 1000,
    maxImageBytes: 1_500_000,
    anthropicTimeoutMs: timeoutMs,
  };
  return createApp({
    config,
    oracle: createClaudeOracle({ client, model: 'claude-haiku-5-5', maxTokens: 1024, effort: 'low' }),
    recognizer: createClaudeRecognizer({ client, model: 'claude-haiku-5-5', maxTokens: 1024, effort: 'low' }),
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

    const { body } = mock.requests[0];
    expect(body.stream).toBe(true);
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(1024);
    expect(body.system).toContain('enchanted diary');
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
  });
});
