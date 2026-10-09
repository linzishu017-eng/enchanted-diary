import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiaryApiError, recognizeHandwriting, streamReply } from '../api';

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
    const reply = await streamReply('hi', [], (f) => fragments.push(f));
    expect(reply).toBe('Hello. Who are you?');
    expect(fragments).toEqual(['Hello.', ' Who are you?']);
  });

  it('throws when the diary reports an error mid-stream', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ndjsonResponse(['{"type":"delta","text":"The "}\n{"type":"error","message":"silent"}\n'])),
    );
    await expect(streamReply('hi', [], () => {})).rejects.toBeInstanceOf(DiaryApiError);
  });
});

describe('recognizeHandwriting', () => {
  it('exposes the server error code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'handwriting_unavailable', message: 'nope' }, { status: 501 })),
    );
    await expect(recognizeHandwriting('data:image/png;base64,AA==')).rejects.toMatchObject({
      code: 'handwriting_unavailable',
    });
  });
});
