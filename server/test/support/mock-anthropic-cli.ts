// Runs the mock Anthropic API standalone for the browser e2e suite: `tsx test/support/mock-anthropic-cli.ts 8790`
import { startMockAnthropic } from './mock-anthropic.js';

const mock = await startMockAnthropic(Number(process.argv[2] ?? 8790));
console.log(`mock Anthropic API listening on ${mock.url}`);
