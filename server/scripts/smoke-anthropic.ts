/**
 * REAL Anthropic API smoke test — spends a few cents of API credit per run.
 * Usage: ANTHROPIC_API_KEY=sk-ant-... npm run smoke:anthropic --workspace server
 *
 * Reads the sample handwriting images in test/fixtures with the configured handwriting
 * model, then asks the reply model for one English and one Chinese diary reply.
 * Everything else in the test suite uses a mock API; this is the only script that
 * talks to Anthropic.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { checkImage } from '../src/lib/image.js';
import { createClaudeOracle } from '../src/services/diary.js';
import { createClaudeRecognizer } from '../src/services/handwriting.js';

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
const oracle = createClaudeOracle({ client, model: config.replyModel, maxTokens: config.replyMaxTokens, effort: config.effort });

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

for (const message of ['Hello diary, is anyone there?', '你好，日记。你还记得我吗？']) {
  let reply = '';
  let deltas = 0;
  for await (const text of oracle.reply({ message, history: [] })) {
    reply += text;
    deltas++;
  }
  const words = reply.trim().split(/\s+/).length;
  check(reply.trim().length > 0 && deltas > 1, `reply to ${JSON.stringify(message)}`, `${deltas} chunks, ${words} words: ${reply}`);
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall real-API checks passed');
process.exit(failures ? 1 : 0);
