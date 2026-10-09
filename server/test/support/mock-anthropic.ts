/**
 * A stand-in for the Anthropic Messages API, served over real HTTP so tests exercise the
 * actual SDK (request building, SSE parsing, structured-output parsing, error classes).
 * It is a MOCK: no model runs, and it cannot read images. It records what it receives.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  path: string;
  headers: IncomingMessage['headers'];
  body: any;
}

export type Scenario =
  | { kind: 'ok' }
  | { kind: 'status'; status: number; type: string }
  | { kind: 'refusal' }
  | { kind: 'max_tokens' }
  | { kind: 'hang' }
  | { kind: 'drop_mid_stream' };

export interface MockState {
  ocr: { text: string; unclear: boolean };
  scenario: Scenario;
  /** Builds the streamed reply from the request; defaults to an echo the tests can assert on. */
  reply: (body: any) => string;
  chunkDelayMs: number;
}

function defaultReply(body: any): string {
  const messages: any[] = body.messages ?? [];
  const last = messages[messages.length - 1];
  const text = typeof last?.content === 'string' ? last.content : '';
  return `I read "${text}". I remember ${messages.length - 1} earlier pages.`;
}

function message(content: any[], stopReason: string) {
  return {
    id: `msg_mock_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: 'mock',
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startMockAnthropic(port = 0) {
  const requests: RecordedRequest[] = [];
  const state: MockState = {
    ocr: { text: 'Hello diary', unclear: false },
    scenario: { kind: 'ok' },
    reply: defaultReply,
    chunkDelayMs: 5,
  };

  const sse = (res: ServerResponse, event: string, data: object) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');

    // Test control endpoint (only used by the e2e suite).
    if (req.url === '/__mock/state' && req.method === 'POST') {
      const patch = JSON.parse(raw || '{}');
      if (patch.ocr) state.ocr = patch.ocr;
      if (patch.scenario) state.scenario = patch.scenario;
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/__mock/reset' && req.method === 'POST') {
      requests.length = 0;
      state.ocr = { text: 'Hello diary', unclear: false };
      state.scenario = { kind: 'ok' };
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/__mock/requests') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(requests));
      return;
    }

    const body = raw ? JSON.parse(raw) : {};
    requests.push({ path: req.url ?? '', headers: req.headers, body });
    const scenario = state.scenario;

    if (scenario.kind === 'status') {
      res
        .writeHead(scenario.status, { 'content-type': 'application/json', 'request-id': 'req_mock' })
        .end(JSON.stringify({ type: 'error', error: { type: scenario.type, message: 'mock failure' } }));
      return;
    }
    if (scenario.kind === 'hang') return; // never respond; the caller's timeout must fire

    if (!body.stream) {
      const stop = scenario.kind === 'refusal' ? 'refusal' : scenario.kind === 'max_tokens' ? 'max_tokens' : 'end_turn';
      const text = scenario.kind === 'ok' ? JSON.stringify(state.ocr) : '';
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message([{ type: 'text', text }], stop)));
      return;
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    sse(res, 'message_start', { message: message([], null as unknown as string) });
    sse(res, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    const words = state.reply(body).match(/\S+\s*/g) ?? [];
    for (const [i, word] of words.entries()) {
      if (scenario.kind === 'drop_mid_stream' && i === 2) {
        res.destroy();
        return;
      }
      sse(res, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text: word } });
      await sleep(state.chunkDelayMs);
    }
    sse(res, 'content_block_stop', { index: 0 });
    const stop = scenario.kind === 'refusal' ? 'refusal' : scenario.kind === 'max_tokens' ? 'max_tokens' : 'end_turn';
    sse(res, 'message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: words.length } });
    sse(res, 'message_stop', {});
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}`,
    requests,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
