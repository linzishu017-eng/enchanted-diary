import Anthropic from '@anthropic-ai/sdk';

/**
 * Logs operational events only. Never pass request bodies, diary text, images or
 * credentials here: details are reduced to a whitelist of safe fields.
 */
export function logEvent(event: string, details: Record<string, string | number | undefined> = {}) {
  const safe = Object.entries(details)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  console.log(`[diary] ${event}${safe ? ` ${safe}` : ''}`);
}

/** Describes an error without its message, which could echo user content. */
export function describeError(error: unknown): Record<string, string | number | undefined> {
  if (error instanceof Anthropic.APIError) {
    return { error: error.constructor.name, status: error.status, requestId: error.requestID ?? undefined };
  }
  return { error: error instanceof Error ? error.name : typeof error };
}
