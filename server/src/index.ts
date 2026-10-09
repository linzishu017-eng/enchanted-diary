import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDemoOracle, createOpenAIOracle } from './services/diary.js';
import { createVisionRecognizer } from './services/handwriting.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();

const oracle = config.openaiApiKey
  ? createOpenAIOracle({
      apiKey: config.openaiApiKey,
      model: config.openaiModel,
      reasoningEffort: config.openaiReasoningEffort,
    })
  : createDemoOracle();

const recognizer = config.visionApiKey
  ? createVisionRecognizer(config.visionApiKey, config.visionLanguageHints)
  : undefined;

const app = createApp({ config, oracle, recognizer });

app.listen(config.port, () => {
  console.log(`Enchanted Diary API listening on :${config.port}`);
  console.log(`  replies:     ${oracle.mode === 'openai' ? `OpenAI (${config.openaiModel})` : 'demo mode (set OPENAI_API_KEY)'}`);
  console.log(`  handwriting: ${recognizer ? 'Google Cloud Vision' : 'disabled (set GOOGLE_CLOUD_VISION_API_KEY)'}`);
});
