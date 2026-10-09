import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import type { Config } from './config.js';
import { toPublicError } from './errors.js';
import { accessCodeGuard, concurrencyLimit, dailyQuota, originGuard } from './guards.js';
import { checkImage, ImageRejected } from './lib/image.js';
import { describeError, logEvent } from './log.js';
import type { DiaryOracle } from './services/diary.js';
import type { HandwritingRecognizer } from './services/handwriting.js';

export interface AppDependencies {
  config: Pick<
    Config,
    | 'allowedOrigins'
    | 'production'
    | 'accessCode'
    | 'rateLimitPerMinute'
    | 'dailyLimitPerIp'
    | 'dailyLimitTotal'
    | 'maxConcurrentRequests'
    | 'maxImageBytes'
    | 'anthropicTimeoutMs'
  >;
  oracle: DiaryOracle;
  recognizer?: HandwritingRecognizer;
  /** Number of passages in the keeper's knowledge base, reported by /api/health. */
  knowledgeEntries?: number;
}

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_TURNS = 20;
const MAX_HISTORY_CHARS = 6_000;

const replySchema = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  history: z
    .array(
      z.object({
        role: z.enum(['writer', 'diary']),
        text: z.string().max(MAX_MESSAGE_LENGTH),
      }),
    )
    .max(100)
    .default([])
    .transform((turns) => {
      // Keep the most recent turns that fit the character budget, to bound input cost.
      const kept = turns.filter((turn) => turn.text.trim()).slice(-MAX_HISTORY_TURNS);
      let budget = MAX_HISTORY_CHARS;
      let start = kept.length;
      while (start > 0 && budget - kept[start - 1].text.length >= 0) budget -= kept[--start].text.length;
      return kept.slice(start);
    }),
});

const recognizeSchema = z.object({ image: z.string().min(1) });

function validationError(error: z.ZodError) {
  return { error: 'invalid_request', message: z.prettifyError(error) };
}

export function createApp({ config, oracle, recognizer, knowledgeEntries = 0 }: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    '/api',
    cors({
      origin: config.allowedOrigins.length > 0 ? config.allowedOrigins : !config.production,
      methods: ['GET', 'POST'],
      allowedHeaders: ['Content-Type', 'X-Diary-Key'],
      maxAge: 600,
    }),
  );
  app.use('/api', originGuard(config));

  const perMinute = rateLimit({
    windowMs: 60_000,
    limit: config.rateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'The ink needs a moment to dry. Try again shortly.' },
  });
  const ai = [perMinute, accessCodeGuard(config), concurrencyLimit(config), dailyQuota(config)];

  // Abort upstream work when the client goes away or the deadline passes.
  const deadline = (res: express.Response) => {
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    return AbortSignal.any([controller.signal, AbortSignal.timeout(config.anthropicTimeoutMs + 5_000)]);
  };

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      replies: oracle.mode,
      handwriting: recognizer ? 'enabled' : 'disabled',
      accessCode: Boolean(config.accessCode),
      knowledge: knowledgeEntries,
    });
  });

  // Base64 inflates by 4/3; allow a little room for the JSON envelope.
  const imageBody = express.json({ limit: Math.ceil(config.maxImageBytes * 1.37) + 1024 });
  app.post('/api/recognize', imageBody, ...ai, async (req, res) => {
    if (!recognizer) {
      res.status(503).json({
        error: 'handwriting_unavailable',
        message: 'Handwriting recognition needs ANTHROPIC_API_KEY to be set on the server.',
      });
      return;
    }
    const parsed = recognizeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError(parsed.error));
      return;
    }

    let image;
    try {
      image = checkImage(parsed.data.image, config.maxImageBytes);
    } catch (error) {
      if (!(error instanceof ImageRejected)) throw error;
      res.status(error.message.includes('larger') ? 413 : 400).json({ error: 'invalid_image', message: error.message });
      return;
    }

    try {
      const result = await recognizer.recognize(image, deadline(res));
      logEvent('recognized', { bytes: image.bytes, chars: result.text.length, unclear: String(result.unclear) });
      res.json(result);
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      const failure = toPublicError(error);
      logEvent('recognize_failed', { code: failure.code, ...describeError(error) });
      res.status(failure.status).json({ error: failure.code, message: failure.message });
    }
  });

  /**
   * Streams the diary's reply as newline-delimited JSON:
   *   {"type":"delta","text":"..."}  (repeated)
   *   {"type":"done"} | {"type":"error","code":"...","message":"..."}
   */
  app.post('/api/reply', express.json({ limit: '64kb' }), ...ai, async (req, res) => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError(parsed.error));
      return;
    }

    const signal = deadline(res);
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (payload: object) => res.write(`${JSON.stringify(payload)}\n`);
    let chars = 0;
    try {
      for await (const text of oracle.reply({ ...parsed.data, signal })) {
        if (!text) continue;
        chars += text.length;
        send({ type: 'delta', text });
      }
      send({ type: 'done' });
      logEvent('replied', { mode: oracle.mode, chars });
    } catch (error) {
      if (res.destroyed) {
        logEvent('reply_aborted', { chars });
      } else {
        const failure = signal.aborted
          ? { code: 'ai_timeout', message: 'The diary took too long to answer.' }
          : toPublicError(error);
        logEvent('reply_failed', { code: failure.code, chars, ...describeError(error) });
        send({ type: 'error', code: failure.code, message: failure.message });
      }
    } finally {
      res.end();
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error?.status === 'number' ? error.status : 500;
    if (status >= 500) logEvent('unhandled_error', describeError(error));
    const code = status === 413 ? 'too_large' : status === 400 ? 'invalid_request' : 'server_error';
    res.status(status).json({ error: code });
  };
  app.use(errorHandler);

  return app;
}
