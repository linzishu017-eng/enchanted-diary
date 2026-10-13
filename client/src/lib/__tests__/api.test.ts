// Unit tests with fetch stubbed out; no server or Anthropic API involved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiaryApiError, recognizeHandwriting, streamReply } from '../api';
import { saveSettings } from '../settings';

function ndjsonResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } });
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('streamReply', () => {
  it('reassembles deltas split across network chunks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        ndjsonResponse(['{"type":"delta","text":"Hel', 'lo."}\n{"type":"delta","text":" Who', ' are you?"}\n{"type":"done"}\n']),
      ),
    );
    const fragments: string[] = [];
    await expect(streamReply('hi', [], (f) => fragments.push(f))).resolves.toBe('Hello. Who are you?');
    expect(fragments).toEqual(['Hello.', ' Who are you?']);
  });

  it('surfaces the server error code from a mid-stream error event', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        ndjsonResponse(['{"type":"delta","text":"The "}\n{"type":"error","code":"reply_refused","message":"no"}\n']),
      ),
    );
    await expect(streamReply('hi', [], () => {})).rejects.toMatchObject({ code: 'reply_refused' });
  });

  it('treats a stream that ends without "done" as interrupted', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ndjsonResponse(['{"type":"delta","text":"The ink "}\n'])));
    const fragments: string[] = [];
    await expect(streamReply('hi', [], (f) => fragments.push(f))).rejects.toMatchObject({ code: 'interrupted' });
    expect(fragments).toEqual(['The ink ']);
  });

  it('reports network failures as offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(streamReply('hi', [], () => {})).rejects.toMatchObject({ code: 'offline' });
  });

  it('sends the passphrase only when one is saved', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ndjsonResponse(['{"type":"done"}\n']));
    vi.stubGlobal('fetch', fetchMock);
    await streamReply('hi', [], () => {});
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)['X-Diary-Key']).toBeUndefined();

    saveSettings({ autoSubmit: false, pauseMs: 3000, review: 'unsure', accessCode: 'nox' });
    await streamReply('hi', [], () => {});
    expect((fetchMock.mock.calls[1][1].headers as Record<string, string>)['X-Diary-Key']).toBe('nox');
  });
});

describe('recognizeHandwriting', () => {
  it('returns the text and whether the diary was unsure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ text: ' 你好 ', unclear: true })));
    await expect(recognizeHandwriting('data:image/png;base64,AA==')).resolves.toEqual({ text: '你好', unclear: true });
  });

  it('exposes the server error code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'handwriting_unavailable', message: 'nope' }, { status: 503 })),
    );
    const error = await recognizeHandwriting('data:image/png;base64,AA==').catch((e) => e);
    expect(error).toBeInstanceOf(DiaryApiError);
    expect(error.code).toBe('handwriting_unavailable');
  });
});
