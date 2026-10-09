export interface DiaryTurn {
  role: 'writer' | 'diary';
  text: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class DiaryApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DiaryApiError';
  }
}

async function errorFrom(res: Response): Promise<DiaryApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  return new DiaryApiError(body.error ?? `http_${res.status}`, body.message ?? res.statusText);
}

/** Sends a PNG data URL of the handwriting and returns the recognized text. */
export async function recognizeHandwriting(image: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${API_BASE}/api/recognize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image }),
    signal,
  });
  if (!res.ok) throw await errorFrom(res);
  const { text } = (await res.json()) as { text: string };
  return text.trim();
}

type ReplyEvent =
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

/**
 * Asks the diary for a reply. `onText` is called with each fragment as it streams in;
 * the full reply is returned once the diary has finished writing.
 */
export async function streamReply(
  message: string,
  history: DiaryTurn[],
  onText: (fragment: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(`${API_BASE}/api/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
    signal,
  });
  if (!res.ok || !res.body) throw await errorFrom(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let reply = '';

  const handle = (line: string) => {
    if (!line.trim()) return false;
    const event = JSON.parse(line) as ReplyEvent;
    if (event.type === 'delta') {
      reply += event.text;
      onText(event.text);
    } else if (event.type === 'error') {
      throw new DiaryApiError('reply_failed', event.message);
    }
    return event.type === 'done';
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (handle(line)) return reply;
    }
  }
  handle(buffer);
  return reply;
}
