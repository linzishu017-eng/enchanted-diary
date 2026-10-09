import OpenAI from 'openai';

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
  readonly mode: 'openai' | 'demo';
  /** Yields the reply in pieces as soon as they are available. */
  reply(request: DiaryReplyRequest): AsyncIterable<string>;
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

export function createOpenAIOracle(options: {
  apiKey: string;
  model: string;
  reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high';
  client?: OpenAI;
}): DiaryOracle {
  const client = options.client ?? new OpenAI({ apiKey: options.apiKey });

  return {
    mode: 'openai',
    async *reply({ message, history, signal }) {
      const stream = await client.responses.create(
        {
          model: options.model,
          instructions: DIARY_INSTRUCTIONS,
          input: [
            ...history.map((turn) => ({
              role: turn.role === 'writer' ? ('user' as const) : ('assistant' as const),
              content: turn.text,
            })),
            { role: 'user' as const, content: message },
          ],
          max_output_tokens: 800,
          ...(options.reasoningEffort && { reasoning: { effort: options.reasoningEffort } }),
          stream: true,
        },
        { signal },
      );

      for await (const event of stream) {
        if (event.type === 'response.output_text.delta') {
          yield event.delta;
        } else if (event.type === 'error') {
          throw new Error(event.message);
        } else if (event.type === 'response.failed') {
          throw new Error(event.response.error?.message ?? 'The response failed');
        }
      }
    },
  };
}

const DEMO_REPLIES: Array<{ match: RegExp; reply: string }> = [
  {
    match: /\b(my name is|i am|i'm|call me)\b/i,
    reply: 'A fine name. I shall remember it, as I remember all who write here. What brings you to my pages?',
  },
  {
    match: /\b(hello|hi|hey|greetings|good (morning|evening|afternoon))\b/i,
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
    match: /\?\s*$/,
    reply: 'Ah, a question. Some answers must be earned, page by page. Tell me first — why do you wish to know?',
  },
];

const DEMO_FALLBACKS = [
  'How curious. Few have written such words to me. Tell me more.',
  'I have read many hands over the years, but yours is new to me. Go on.',
  'Your words sink into my pages like rain into old earth. What else do you carry?',
];

/** Used when no OpenAI key is configured, so the diary can still be explored. */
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
