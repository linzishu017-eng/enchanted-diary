import Anthropic from '@anthropic-ai/sdk';
import { ReplyRefused } from './services/diary.js';
import { RecognitionFailed } from './services/handwriting.js';

export interface PublicError {
  status: number;
  code: string;
  message: string;
}

/** Turns an upstream failure into a status, a stable code for the client, and a safe message. */
export function toPublicError(error: unknown): PublicError {
  if (error instanceof RecognitionFailed) {
    return { status: 422, code: 'recognition_failed', message: 'The ink could not be read.' };
  }
  if (error instanceof ReplyRefused) {
    return { status: 422, code: 'reply_refused', message: 'The diary will not answer that.' };
  }
  // APIConnectionError (and its timeout subclass) extends APIError in the TS SDK, so check it first.
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return { status: 504, code: 'ai_timeout', message: 'The diary took too long to answer.' };
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { status: 502, code: 'ai_unreachable', message: 'The diary could not be reached.' };
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return { status: 502, code: 'ai_misconfigured', message: 'The diary is not configured correctly.' };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { status: 503, code: 'ai_busy', message: 'The diary is overwhelmed. Try again shortly.' };
  }
  if (error instanceof Anthropic.APIError) {
    const busy = error.status === 529 || (error.status ?? 0) >= 500;
    return busy
      ? { status: 503, code: 'ai_busy', message: 'The diary is overwhelmed. Try again shortly.' }
      : { status: 502, code: 'ai_rejected', message: 'The diary could not answer that.' };
  }
  return { status: 500, code: 'server_error', message: 'Something went wrong.' };
}
