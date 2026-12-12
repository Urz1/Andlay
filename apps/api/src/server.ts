import { warmInterpreter } from './interpret.js';
import fs from 'node:fs';
import path from 'node:path';
import { createAppServer } from './app.js';
import { createPgStore, pgUrlFromEnv } from './pgStore.js';

const PORT = Number(process.env.PORT ?? 4000);
const DATA_FILE =
  process.env.DATA_FILE ?? path.resolve(process.cwd(), 'data/state.json');
const pgUrl = pgUrlFromEnv();
const pgStore = pgUrl ? await createPgStore(pgUrl) : undefined;
if (pgStore) console.log('Andlay API storage: Postgres');
let initialSnapshot = await pgStore?.load();
if (pgStore && !initialSnapshot && fs.existsSync(DATA_FILE)) {
  // First run on Postgres: import the existing JSON state once.
  try {
    initialSnapshot = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    pgStore.save(initialSnapshot as never);
    console.log('Imported existing state file into Postgres');
  } catch {
    /* ignore corrupt file */
  }
}
const server = createAppServer({
  // With Postgres the JSON file is only a first-run import source and is not written.
  dataFilePath: pgStore ? undefined : DATA_FILE,
  initialSnapshot,
  onPersist: pgStore ? (snap) => pgStore.save(snap) : undefined,
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void (pgStore ? pgStore.close() : Promise.resolve()).finally(() => process.exit(0)));
}

server.listen(PORT, () => {
  console.log(`Andlay API listening on http://localhost:${PORT}`);
  warmInterpreter();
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
