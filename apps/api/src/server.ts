import path from 'node:path';
import { createAppServer } from './app.js';

const PORT = Number(process.env.PORT ?? 4000);
const DATA_FILE =
  process.env.DATA_FILE ?? path.resolve(process.cwd(), 'data/state.json');
const server = createAppServer({ dataFilePath: DATA_FILE });

server.listen(PORT, () => {
  console.log(`Inclusive Mobility API listening on http://localhost:${PORT}`);
});
