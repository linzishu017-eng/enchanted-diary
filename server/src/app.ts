import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import type { Config } from './config.js';
import type { DiaryOracle } from './services/diary.js';
import { HandwritingError, type HandwritingRecognizer } from './services/handwriting.js';

export interface AppDependencies {
  config: Pick<Config, 'allowedOrigins' | 'rateLimitPerMinute'>;
  oracle: DiaryOracle;
  recognizer?: HandwritingRecognizer;
}

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_TURNS = 20;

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
    .transform((turns) => turns.filter((turn) => turn.text.trim()).slice(-MAX_HISTORY_TURNS)),
});

const recognizeSchema = z.object({
  // A PNG or JPEG data URL, or bare base64. ~4 MB of base64 is plenty for a page of ink.
  image: z
    .string()
    .max(4_000_000)
    .transform((value) => value.replace(/^data:image\/(png|jpeg);base64,/, ''))
    .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value), 'image must be base64 encoded'),
});

export function createApp({ config, oracle, recognizer }: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: config.allowedOrigins.length > 0 ? config.allowedOrigins : true,
      methods: ['GET', 'POST'],
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: config.rateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'rate_limited', message: 'The ink needs a moment to dry. Try again shortly.' },
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      replies: oracle.mode,
      handwriting: recognizer ? 'enabled' : 'disabled',
    });
  });

  app.post('/api/recognize', limiter, async (req, res) => {
    if (!recognizer) {
      res.status(501).json({
        error: 'handwriting_unavailable',
        message: 'Handwriting recognition is not configured on this server.',
      });
      return;
    }

    const parsed = recognizeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: z.prettifyError(parsed.error) });
      return;
    }

    try {
      const text = await recognizer.recognize(parsed.data.image);
      res.json({ text });
    } catch (error) {
      console.error('Handwriting recognition failed:', error);
      const status = error instanceof HandwritingError ? error.status : 502;
      res.status(status).json({ error: 'recognition_failed', message: 'The ink could not be read.' });
    }
  });

  /**
   * Streams the diary's reply as newline-delimited JSON:
   *   {"type":"delta","text":"..."}  (repeated)
   *   {"type":"done"} | {"type":"error","message":"..."}
   */
  app.post('/api/reply', limiter, async (req, res) => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: z.prettifyError(parsed.error) });
      return;
    }

    const controller = new AbortController();
    res.on('close', () => controller.abort());

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (payload: object) => res.write(`${JSON.stringify(payload)}\n`);

    try {
      for await (const text of oracle.reply({ ...parsed.data, signal: controller.signal })) {
        if (text) send({ type: 'delta', text });
      }
      send({ type: 'done' });
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error('Diary reply failed:', error);
        send({ type: 'error', message: 'The diary has fallen silent.' });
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
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status === 413 ? 'too_large' : 'server_error' });
  };
  app.use(errorHandler);

  return app;
}
