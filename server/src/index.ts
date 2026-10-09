import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { logEvent } from './log.js';
import { createClaudeOracle, createDemoOracle } from './services/diary.js';
import { createClaudeRecognizer } from './services/handwriting.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();

// The key is read here and handed to the SDK client only; it never leaves the server.
const client = config.anthropicApiKey
  ? new Anthropic({ apiKey: config.anthropicApiKey, timeout: config.anthropicTimeoutMs, maxRetries: 2 })
  : undefined;

const oracle = client
  ? createClaudeOracle({ client, model: config.replyModel, maxTokens: config.replyMaxTokens, effort: config.effort })
  : createDemoOracle();

const recognizer = client
  ? createClaudeRecognizer({
      client,
      model: config.handwritingModel,
      maxTokens: config.handwritingMaxTokens,
      effort: config.effort,
    })
  : undefined;

if (!client) {
  logEvent('warning', { detail: 'ANTHROPIC_API_KEY is not set: replies run in demo mode and handwriting is disabled' });
}
if (config.production && config.allowedOrigins.length === 0) {
  logEvent('warning', { detail: 'ALLOWED_ORIGINS is empty: only same-origin browser requests will be accepted' });
}

createApp({ config, oracle, recognizer }).listen(config.port, () => {
  logEvent('listening', {
    port: config.port,
    replies: client ? config.replyModel : 'demo',
    handwriting: client ? config.handwritingModel : 'disabled',
    accessCode: config.accessCode ? 'required' : 'off',
  });
});
