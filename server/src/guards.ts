import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Config } from './config.js';
import { logEvent } from './log.js';

type GuardConfig = Pick<
  Config,
  'allowedOrigins' | 'production' | 'accessCode' | 'dailyLimitPerIp' | 'dailyLimitTotal' | 'maxConcurrentRequests'
>;

/**
 * Browsers always send Origin on cross-site POSTs. Reject origins that are not configured
 * (CORS headers alone would not stop the request from running and costing money).
 */
export function originGuard(config: GuardConfig): RequestHandler {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (!origin) return next();
    const self = `${req.protocol}://${req.get('host')}`;
    const allowed =
      origin === self ||
      config.allowedOrigins.includes(origin) ||
      (!config.production && config.allowedOrigins.length === 0);
    if (allowed) return next();
    res.status(403).json({ error: 'origin_not_allowed', message: 'This origin may not use the diary.' });
  };
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** When DIARY_ACCESS_CODE is set, AI requests must carry it in the X-Diary-Key header. */
export function accessCodeGuard(config: GuardConfig): RequestHandler {
  return (req, res, next) => {
    if (!config.accessCode) return next();
    const given = req.get('x-diary-key') ?? '';
    if (given && sameSecret(given, config.accessCode)) return next();
    res.status(401).json({ error: 'access_code_required', message: 'The diary answers only to those who know the word.' });
  };
}

/**
 * Hard daily ceilings, per client IP and for the whole server, so a leaked URL cannot
 * run up an unbounded bill. Counters live in memory and reset at UTC midnight.
 */
export function dailyQuota(config: GuardConfig): RequestHandler {
  let day = '';
  let total = 0;
  let warned = false;
  const perIp = new Map<string, number>();

  return (req, res, next) => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      total = 0;
      warned = false;
      perIp.clear();
    }
    const ip = req.ip ?? 'unknown';
    const used = perIp.get(ip) ?? 0;
    if (total >= config.dailyLimitTotal || used >= config.dailyLimitPerIp) {
      if (total >= config.dailyLimitTotal && !warned) {
        warned = true;
        logEvent('daily_limit_reached', { scope: 'total' });
      }
      res.status(429).json({ error: 'daily_limit', message: 'The diary has written all it can for today.' });
      return;
    }
    total += 1;
    perIp.set(ip, used + 1);
    next();
  };
}

/**
 * One AI request at a time per client, and a small server-wide ceiling, so a single visitor
 * cannot fan out parallel requests and a burst of visitors cannot pile up upstream calls.
 */
export function concurrencyLimit(config: GuardConfig): RequestHandler {
  let active = 0;
  const perIp = new Set<string>();

  return (req, res, next) => {
    const ip = req.ip ?? 'unknown';
    if (perIp.has(ip) || active >= config.maxConcurrentRequests) {
      res.status(429).json({ error: 'busy', message: 'The diary is still writing. Wait for the ink to dry.' });
      return;
    }
    active += 1;
    perIp.add(ip);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active -= 1;
      perIp.delete(ip);
    };
    res.on('finish', release);
    res.on('close', release);
    next();
  };
}
