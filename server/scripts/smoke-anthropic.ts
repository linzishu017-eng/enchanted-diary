/**
 * REAL Anthropic API smoke test — spends a few cents of API credit per run.
 * Usage: ANTHROPIC_API_KEY=sk-ant-... npm run smoke:anthropic --workspace server
 *
 * Reads the sample handwriting images in test/fixtures with the configured handwriting
 * model, then checks real replies: casual conversation in English and Chinese, answers grounded
 * in an invented test persona (test/fixtures/knowledge), and refusals to invent missing facts.
 * Everything else in the test suite uses a mock API; this is the only script that
 * talks to Anthropic.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { checkImage } from '../src/lib/image.js';
import { createClaudeOracle } from '../src/services/diary.js';
import { createClaudeRecognizer } from '../src/services/handwriting.js';
import { loadKnowledgeBase } from '../src/services/knowledge.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
if (!config.anthropicApiKey) {
  console.log('SKIPPED: ANTHROPIC_API_KEY is not set, so no real API call was made.');
  process.exit(0);
}

const client = new Anthropic({ apiKey: config.anthropicApiKey, timeout: config.anthropicTimeoutMs, maxRetries: 2 });
const recognizer = createClaudeRecognizer({
  client,
  model: config.handwritingModel,
  maxTokens: config.handwritingMaxTokens,
  effort: config.effort,
});
// An invented test persona, so grounded answers can be checked without real personal data.
const knowledge = loadKnowledgeBase(new URL('../test/fixtures/knowledge/', import.meta.url).pathname);
const oracle = createClaudeOracle({
  client,
  model: config.replyModel,
  maxTokens: config.replyMaxTokens,
  effort: config.effort,
  knowledge,
});

/** Runs one turn and reports the reply plus the routing and grounding decisions it logged. */
async function turn(message: string, using = oracle) {
  const events: string[] = [];
  const log = console.log;
  console.log = (line?: unknown, ...rest: unknown[]) => {
    if (typeof line === 'string' && line.startsWith('[diary] ')) events.push(line.slice(8));
    else log(line, ...rest);
  };
  let reply = '';
  let deltas = 0;
  try {
    for await (const text of using.reply({ message, history: [] })) {
      reply += text;
      deltas++;
    }
  } finally {
    console.log = log;
  }
  return { reply, deltas, events: events.join(' | ') };
}

const SAMPLES = [
  { file: 'handwriting-en.png', expect: ['hello', 'diary', 'anyone', 'there'] },
  { file: 'handwriting-zh.png', expect: ['你好', '日记', '记得'] },
  { file: 'handwriting-zh-strokes.png', expect: ['中', '人', '大'] },
];

let failures = 0;
const check = (ok: boolean, label: string, detail: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
  if (!ok) failures++;
};

console.log(`handwriting model: ${config.handwritingModel}, reply model: ${config.replyModel}, effort: ${config.effort}\n`);

for (const sample of SAMPLES) {
  const path = new URL(`../test/fixtures/${sample.file}`, import.meta.url);
  const image = checkImage(readFileSync(path).toString('base64'), config.maxImageBytes);
  const started = Date.now();
  const result = await recognizer.recognize(image);
  const found = sample.expect.filter((word) => result.text.toLowerCase().includes(word.toLowerCase()));
  check(
    found.length === sample.expect.length,
    `recognize ${sample.file}`,
    `${JSON.stringify(result.text)} unclear=${result.unclear} (${Date.now() - started} ms)`,
  );
}

for (const message of ['Hello diary, is anyone there?', '你好，日记。今天下雨了。']) {
  const { reply, deltas, events } = await turn(message);
  const words = reply.trim().split(/\s+/).length;
  check(
    reply.trim().length > 0 && deltas > 1 && events.includes('kind=casual'),
    `casual reply to ${JSON.stringify(message)}`,
    `${deltas} chunks, ${words} words [${events}]: ${reply}`,
  );
}

for (const [message, expected] of [
  ['Where did you study?', 'Harbourside'],
  ['你在哪里上的大学？', 'Harbourside'],
  ['What app did your keeper build?', 'Tidewatch'],
]) {
  const { reply, events } = await turn(message);
  check(
    events.includes('outcome=answered') && reply.includes(expected),
    `grounded answer to ${JSON.stringify(message)}`,
    `[${events}]: ${reply}`,
  );
}

for (const message of ['What is your favourite food?', '你有兄弟姐妹吗？', 'How old are you?']) {
  const { reply, events } = await turn(message);
  check(
    events.includes('kind=personal') && !events.includes('outcome=answered'),
    `no invented answer to ${JSON.stringify(message)}`,
    `[${events}]: ${reply}`,
  );
}

// Lin's real knowledge base: paraphrases (and broken grammar) of one question it answers.
const linOracle = createClaudeOracle({
  client,
  model: config.replyModel,
  maxTokens: config.replyMaxTokens,
  effort: config.effort,
  knowledge: loadKnowledgeBase(new URL('../knowledge/', import.meta.url).pathname),
});
for (const message of [
  'why lin do this diary',
  'Why did Lin create this diary?',
  'Why did he make this?',
  'What inspired Lin to build Enchanted Diary?',
  "What's the purpose of this diary?",
]) {
  const { reply, events } = await turn(message, linOracle);
  check(
    events.includes('outcome=answered') && /harry potter/i.test(reply),
    `paraphrase answered from Lin's knowledge base: ${JSON.stringify(message)}`,
    `[${events}]: ${reply}`,
  );
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall real-API checks passed');
process.exit(failures ? 1 : 0);
