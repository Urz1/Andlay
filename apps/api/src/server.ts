import path from 'node:path';
import { createAppServer } from './app.js';

const PORT = Number(process.env.PORT ?? 4000);
const DATA_FILE =
  process.env.DATA_FILE ?? path.resolve(process.cwd(), 'data/state.json');
const server = createAppServer({ dataFilePath: DATA_FILE });

server.listen(PORT, () => {
  console.log(`Inclusive Mobility API listening on http://localhost:${PORT}`);
});

// Keep the language model loaded. A cold load takes about 12 s on CPU, which is longer than a rider
// will wait, so the first question after a quiet spell would otherwise get the basic answer.
const ollamaUrl = (process.env.OLLAMA_URL ?? 'http://localhost:11434').trim().replace(/\/+$/, '');
const ollamaModel = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
const keepWarm = (): void => {
  fetch(`${ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: ollamaModel, keep_alive: process.env.OLLAMA_KEEP_ALIVE ?? '30m' }),
    signal: AbortSignal.timeout(60_000),
  }).catch(() => undefined);
};
if (process.env.OLLAMA_WARMUP !== '0') {
  keepWarm();
  setInterval(keepWarm, 4 * 60_000).unref();
}
