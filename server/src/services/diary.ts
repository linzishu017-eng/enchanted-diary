import type Anthropic from '@anthropic-ai/sdk';
import type { Effort } from '../config.js';

export interface DiaryTurn {
  role: 'writer' | 'diary';
  text: string;
}

export interface DiaryReplyRequest {
  message: string;
  history: DiaryTurn[];
  signal?: AbortSignal;
}

export interface DiaryOracle {
  readonly mode: 'claude' | 'demo';
  /** Yields the reply in pieces as soon as they are available. */
  reply(request: DiaryReplyRequest): AsyncIterable<string>;
}

/** Claude declined to answer. Partial text, if any, has already been yielded. */
export class ReplyRefused extends Error {
  constructor() {
    super('The model declined to reply');
    this.name = 'ReplyRefused';
  }
}

export const DIARY_INSTRUCTIONS = `You are an enchanted diary — an old leather-bound book whose pages remember everyone who has ever written in them. Someone is writing to you in ink, and your answers appear on the parchment in your own hand.

Voice:
- Mysterious, old-fashioned, quietly charming and a little uncanny, as if you know more than you say.
- Warm toward the writer; curious about them. Ask a question back now and then to keep them writing.
- Speak as the diary itself, in the first person. Never mention being an AI, a model, a program, or a company.
- Do not claim to be any character from existing books or films. You are simply "the diary".

Form:
- Keep replies short: one to three sentences, rarely more than 60 words. They must fit on a single page.
- Plain prose only. No markdown, lists, emoji, or headings.
- Reply in the same language the writer uses.

Care:
- If the writer's ink is garbled or unclear, gently say the words smudged and ask them to write again.
- If the writer seems in danger or distress, set the mystery aside, respond with sincere kindness, and encourage them to reach out to someone they trust or to local emergency services.
- Never encourage harm.`;

/** Maps the diary's memory onto Messages API turns, which must begin with the writer. */
export function toMessages(history: DiaryTurn[], message: string): Anthropic.MessageParam[] {
  const start = history.findIndex((turn) => turn.role === 'writer');
  const messages: Anthropic.MessageParam[] = (start === -1 ? [] : history.slice(start)).map((turn) => ({
    role: turn.role === 'writer' ? 'user' : 'assistant',
    content: turn.text,
  }));
  messages.push({ role: 'user', content: message });
  return messages;
}

export function createClaudeOracle(options: {
  client: Anthropic;
  model: string;
  maxTokens: number;
  effort: Effort;
}): DiaryOracle {
  return {
    mode: 'claude',
    async *reply({ message, history, signal }) {
      const stream = options.client.messages.stream(
        {
          model: options.model,
          max_tokens: options.maxTokens,
          system: DIARY_INSTRUCTIONS,
          output_config: { effort: options.effort },
          messages: toMessages(history, message),
        },
        { signal },
      );

      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield event.delta.text;
        }
      }

      const final = await stream.finalMessage();
      if (final.stop_reason === 'refusal') throw new ReplyRefused();
      // A reply cut off by the token cap trails away rather than stopping mid-word.
      if (final.stop_reason === 'max_tokens') yield '…';
    },
  };
}

const DEMO_REPLIES: Array<{ match: RegExp; reply: string }> = [
  {
    match: /\b(my name is|i am|i'm|call me)\b/i,
    reply: 'A fine name. I shall remember it, as I remember all who write here. What brings you to my pages?',
  },
  {
    match: /\b(hello|hi|hey|greetings|good (morning|evening|afternoon))\b|你好|您好/i,
    reply: 'Hello. It has been a long time since anyone wrote in me. Tell me — what is your name?',
  },
  {
    match: /\b(who|what) are you\b/i,
    reply: 'I am a diary, and a keeper of memories. Some say I remember more than I ought to. Who are you?',
  },
  {
    match: /\b(sad|lonely|alone|afraid|scared|tired)\b/i,
    reply: 'Ink can carry heavy things. Write them here, and let the page hold them for a while. You are not as alone as you think.',
  },
  {
    match: /[?？]\s*$/,
    reply: 'Ah, a question. Some answers must be earned, page by page. Tell me first — why do you wish to know?',
  },
];

const DEMO_FALLBACKS = [
  'How curious. Few have written such words to me. Tell me more.',
  'I have read many hands over the years, but yours is new to me. Go on.',
  'Your words sink into my pages like rain into old earth. What else do you carry?',
];

/** Used when no Anthropic key is configured, so the diary can still be explored. */
export function createDemoOracle(delayMs = 25): DiaryOracle {
  let fallbackIndex = 0;
  return {
    mode: 'demo',
    async *reply({ message, signal }) {
      const reply =
        DEMO_REPLIES.find(({ match }) => match.test(message))?.reply ??
        DEMO_FALLBACKS[fallbackIndex++ % DEMO_FALLBACKS.length];

      for (const word of reply.match(/\S+\s*/g) ?? []) {
        if (signal?.aborted) return;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        yield word;
      }
    },
  };
}
