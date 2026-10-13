export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

export interface Config {
  port: number;
  production: boolean;
  /** Origins allowed to call the API from a browser. Empty = same-origin only in production, any in development. */
  allowedOrigins: string[];

  anthropicApiKey?: string;
  replyModel: string;
  handwritingModel: string;
  /** Re-reads unsure handwriting with this model before the diary answers. Undefined = off. */
  handwritingFallbackModel?: string;
  effort: Effort;
  replyMaxTokens: number;
  handwritingMaxTokens: number;
  anthropicTimeoutMs: number;

  maxImageBytes: number;
  rateLimitPerMinute: number;
  dailyLimitPerIp: number;
  dailyLimitTotal: number;
  /** AI requests handled at once, server-wide. Each client may have only one in flight. */
  maxConcurrentRequests: number;
  /** Optional shared passphrase; when set, every AI request must carry it. */
  accessCode?: string;
  /** Directory of the keeper's knowledge base (Markdown or text files). */
  knowledgeDir?: string;
}

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Unset means the default stronger reader; "off" (or "none") disables the second look. */
function fallbackModel(value: string | undefined): string | undefined {
  const model = value?.trim();
  if (model === undefined || model === '') return 'claude-sonnet-5-5';
  return /^(off|none)$/i.test(model) ? undefined : model;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const effort = env.CLAUDE_EFFORT?.trim();
  return {
    port: int(env.PORT, 8787, 1, 65535),
    production: env.NODE_ENV === 'production',
    allowedOrigins: list(env.ALLOWED_ORIGINS),

    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
    replyModel: env.CLAUDE_REPLY_MODEL?.trim() || 'claude-haiku-5-5',
    handwritingModel: env.CLAUDE_HANDWRITING_MODEL?.trim() || 'claude-haiku-5-5',
    handwritingFallbackModel: fallbackModel(env.CLAUDE_HANDWRITING_FALLBACK_MODEL),
    effort: EFFORT_LEVELS.find((level) => level === effort) ?? 'low',
    // Thinking tokens count toward these caps, so leave headroom above the ~60-word replies.
    replyMaxTokens: int(env.REPLY_MAX_TOKENS, 1024, 256, 4096),
    handwritingMaxTokens: int(env.HANDWRITING_MAX_TOKENS, 1024, 256, 4096),
    anthropicTimeoutMs: int(env.ANTHROPIC_TIMEOUT_MS, 30_000, 5_000, 120_000),

    maxImageBytes: int(env.MAX_IMAGE_BYTES, 1_500_000, 50_000, 5_000_000),
    rateLimitPerMinute: int(env.RATE_LIMIT_PER_MINUTE, 10, 1, 1000),
    dailyLimitPerIp: int(env.DAILY_LIMIT_PER_IP, 200, 1, 100_000),
    dailyLimitTotal: int(env.DAILY_LIMIT_TOTAL, 2000, 1, 1_000_000),
    maxConcurrentRequests: int(env.MAX_CONCURRENT_REQUESTS, 4, 1, 100),
    accessCode: env.DIARY_ACCESS_CODE?.trim() || undefined,
    knowledgeDir: env.KNOWLEDGE_DIR?.trim() || undefined,
  };
}
