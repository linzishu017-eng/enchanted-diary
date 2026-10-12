import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { logEvent } from './log.js';
import { createClaudeOracle, createDemoOracle } from './services/diary.js';
import { createClaudeRecognizer } from './services/handwriting.js';
import { loadKnowledgeBase } from './services/knowledge.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();

// server/knowledge, whether running from src/ (tsx) or dist/ (node).
const knowledgeDir = config.knowledgeDir ?? fileURLToPath(new URL('../knowledge/', import.meta.url));
const knowledge = loadKnowledgeBase(knowledgeDir);

// The key is read here and handed to the SDK client only; it never leaves the server.
const client = config.anthropicApiKey
  ? new Anthropic({ apiKey: config.anthropicApiKey, timeout: config.anthropicTimeoutMs, maxRetries: 2 })
  : undefined;

const oracle = client
  ? createClaudeOracle({
      client,
      model: config.replyModel,
      maxTokens: config.replyMaxTokens,
      effort: config.effort,
      knowledge,
    })
  : createDemoOracle();

const recognizer = client
  ? createClaudeRecognizer({
      client,
      model: config.handwritingModel,
      fallbackModel: config.handwritingFallbackModel,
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

if (knowledge.chunks.length === 0) {
  logEvent('warning', { detail: 'the knowledge base is empty: questions about the keeper will be politely refused' });
}

createApp({ config, oracle, recognizer, knowledgeEntries: knowledge.chunks.length }).listen(config.port, () => {
  logEvent('listening', {
    port: config.port,
    replies: client ? config.replyModel : 'demo',
    handwriting: client ? config.handwritingModel : 'disabled',
    reread: client ? (config.handwritingFallbackModel ?? 'off') : undefined,
    accessCode: config.accessCode ? 'required' : 'off',
    knowledge: knowledge.chunks.length,
  });
});
