export interface Config {
  port: number;
  allowedOrigins: string[];
  openaiApiKey?: string;
  openaiModel: string;
  openaiReasoningEffort?: 'minimal' | 'low' | 'medium' | 'high';
  visionApiKey?: string;
  visionLanguageHints: string[];
  rateLimitPerMinute: number;
}

const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high'] as const;

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const effort = env.OPENAI_REASONING_EFFORT?.trim();
  return {
    port: Number(env.PORT) || 8787,
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    openaiApiKey: env.OPENAI_API_KEY?.trim() || undefined,
    openaiModel: env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini',
    openaiReasoningEffort: REASONING_EFFORTS.find((e) => e === effort),
    visionApiKey: env.GOOGLE_CLOUD_VISION_API_KEY?.trim() || undefined,
    visionLanguageHints: env.VISION_LANGUAGE_HINTS === undefined
      ? ['en-t-i0-handwrit']
      : list(env.VISION_LANGUAGE_HINTS),
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE) || 20,
  };
}
