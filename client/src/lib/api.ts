import { loadSettings } from './settings';

export interface DiaryTurn {
  role: 'writer' | 'diary';
  text: string;
}

export interface Recognition {
  text: string;
  unclear: boolean;
}

export interface Health {
  replies: 'claude' | 'demo';
  handwriting: 'enabled' | 'disabled';
  accessCode: boolean;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const RECOGNIZE_TIMEOUT_MS = 45_000;
const REPLY_TIMEOUT_MS = 60_000;

export class DiaryApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DiaryApiError';
  }
}

/** Combines a caller's signal with a deadline (AbortSignal.any is missing on older iOS). */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DiaryApiError('timeout', 'The request timed out')), ms);
  const stop = () => {
    clearTimeout(timer);
    controller.abort(signal?.reason);
  };
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return controller.signal;
}

function headers(): HeadersInit {
  const { accessCode } = loadSettings();
  return {
    'Content-Type': 'application/json',
    ...(accessCode && { 'X-Diary-Key': accessCode }),
  };
}

async function errorFrom(res: Response): Promise<DiaryApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  return new DiaryApiError(body.error ?? `http_${res.status}`, body.message ?? res.statusText);
}

async function request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, { ...init, signal });
  } catch (error) {
    if (signal.aborted && signal.reason instanceof DiaryApiError) throw signal.reason;
    if (signal.aborted) throw error;
    throw new DiaryApiError('offline', 'The diary could not be reached');
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<Health | null> {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { signal: withTimeout(signal, 10_000) });
    return res.ok ? ((await res.json()) as Health) : null;
  } catch {
    return null;
  }
}

/** Sends a PNG data URL of the handwriting and returns what the diary read. */
export async function recognizeHandwriting(image: string, signal?: AbortSignal): Promise<Recognition> {
  const res = await request(
    '/api/recognize',
    { method: 'POST', headers: headers(), body: JSON.stringify({ image }) },
    withTimeout(signal, RECOGNIZE_TIMEOUT_MS),
  );
  if (!res.ok) throw await errorFrom(res);
  const body = (await res.json()) as Recognition;
  return { text: body.text.trim(), unclear: Boolean(body.unclear) };
}

type ReplyEvent =
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; code?: string; message: string };

/**
 * Asks the diary for a reply. `onText` is called with each fragment as it streams in;
 * the full reply is returned once the diary has finished writing. If the stream breaks,
 * the error carries `partial` so the caller can keep what was already written.
 */
export async function streamReply(
  message: string,
  history: DiaryTurn[],
  onText: (fragment: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const deadline = withTimeout(signal, REPLY_TIMEOUT_MS);
  const res = await request(
    '/api/reply',
    { method: 'POST', headers: headers(), body: JSON.stringify({ message, history }) },
    deadline,
  );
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
      throw new DiaryApiError(event.code ?? 'reply_failed', event.message);
    }
    return event.type === 'done';
  };

  try {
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
    if (handle(buffer)) return reply;
  } catch (error) {
    if (error instanceof DiaryApiError) throw error;
    if (deadline.aborted && deadline.reason instanceof DiaryApiError) throw deadline.reason;
    if (signal?.aborted) throw error;
    throw new DiaryApiError('interrupted', 'The reply was interrupted');
  }
  // The connection closed without a final event: treat it as an interruption.
  throw new DiaryApiError('interrupted', 'The reply was interrupted');
}
