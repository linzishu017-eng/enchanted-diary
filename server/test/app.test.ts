import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createDemoOracle, type DiaryOracle } from '../src/services/diary.js';
import {
  createVisionRecognizer,
  normalizeRecognizedText,
  type HandwritingRecognizer,
} from '../src/services/handwriting.js';

const config = { allowedOrigins: [], rateLimitPerMinute: 1000 };

function parseNdjson(text: string) {
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

describe('GET /api/health', () => {
  it('reports which services are active', async () => {
    const app = createApp({ config, oracle: createDemoOracle(0) });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', replies: 'demo', handwriting: 'disabled' });
  });
});

describe('POST /api/reply', () => {
  it('streams the reply as ndjson deltas followed by done', async () => {
    const app = createApp({ config, oracle: createDemoOracle(0) });
    const res = await request(app).post('/api/reply').send({ message: 'Hello diary' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    const events = parseNdjson(res.text);
    expect(events.at(-1)).toEqual({ type: 'done' });
    const reply = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
    expect(reply).toMatch(/^Hello\./);
  });

  it('passes trimmed history to the oracle', async () => {
    const reply = vi.fn(async function* () {
      yield 'ok';
    });
    const oracle: DiaryOracle = { mode: 'openai', reply };
    const app = createApp({ config, oracle });
    const history = Array.from({ length: 30 }, (_, i) => ({
      role: i % 2 ? 'diary' : 'writer',
      text: `turn ${i}`,
    }));

    await request(app).post('/api/reply').send({ message: '  hi  ', history });

    const args = reply.mock.calls[0][0];
    expect(args.message).toBe('hi');
    expect(args.history).toHaveLength(20);
    expect(args.history[0].text).toBe('turn 10');
  });

  it('rejects empty messages', async () => {
    const app = createApp({ config, oracle: createDemoOracle(0) });
    const res = await request(app).post('/api/reply').send({ message: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('emits an error event when the oracle fails mid-stream', async () => {
    const oracle: DiaryOracle = {
      mode: 'openai',
      async *reply() {
        yield 'The ink ';
        throw new Error('boom');
      },
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApp({ config, oracle });
    const res = await request(app).post('/api/reply').send({ message: 'hi' });
    spy.mockRestore();

    expect(parseNdjson(res.text)).toEqual([
      { type: 'delta', text: 'The ink ' },
      { type: 'error', message: 'The diary has fallen silent.' },
    ]);
  });
});

describe('POST /api/recognize', () => {
  const image = 'data:image/png;base64,iVBORw0KGgo=';

  it('returns 501 when handwriting recognition is not configured', async () => {
    const app = createApp({ config, oracle: createDemoOracle(0) });
    const res = await request(app).post('/api/recognize').send({ image });
    expect(res.status).toBe(501);
    expect(res.body.error).toBe('handwriting_unavailable');
  });

  it('strips the data URL prefix and returns recognized text', async () => {
    const recognize = vi.fn(async () => 'Hello there');
    const recognizer: HandwritingRecognizer = { recognize };
    const app = createApp({ config, oracle: createDemoOracle(0), recognizer });

    const res = await request(app).post('/api/recognize').send({ image });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ text: 'Hello there' });
    expect(recognize).toHaveBeenCalledWith('iVBORw0KGgo=');
  });

  it('rejects non-base64 payloads', async () => {
    const recognizer: HandwritingRecognizer = { recognize: vi.fn() };
    const app = createApp({ config, oracle: createDemoOracle(0), recognizer });
    const res = await request(app).post('/api/recognize').send({ image: 'not base64!' });
    expect(res.status).toBe(400);
  });
});

describe('createVisionRecognizer', () => {
  it('sends a DOCUMENT_TEXT_DETECTION request with handwriting hints', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ responses: [{ fullTextAnnotation: { text: 'Is anyone\nthere?\n' } }] }),
    );
    const recognizer = createVisionRecognizer('key 123', ['en-t-i0-handwrit'], fetchImpl);

    await expect(recognizer.recognize('abc=')).resolves.toBe('Is anyone there?');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('key=key%20123');
    expect(JSON.parse(init.body as string)).toEqual({
      requests: [
        {
          image: { content: 'abc=' },
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
          imageContext: { languageHints: ['en-t-i0-handwrit'] },
        },
      ],
    });
  });

  it('surfaces Vision API errors', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ error: { message: 'API key not valid' } }, { status: 400 }),
    );
    const recognizer = createVisionRecognizer('bad', [], fetchImpl);
    await expect(recognizer.recognize('abc=')).rejects.toThrow('API key not valid');
  });
});

describe('normalizeRecognizedText', () => {
  it('joins wrapped lines but keeps paragraphs', () => {
    expect(normalizeRecognizedText('Dear diary,\nhow are\nyou?\n\nI am well.\n')).toBe(
      'Dear diary, how are you?\nI am well.',
    );
  });
});
