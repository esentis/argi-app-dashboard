// Command-line sync: `npm run sync` (or `npm run sync -- --full` to re-read all history).
import { createContext } from '../server/context.js';
import { runSync } from '../server/sync.js';

const ctx = createContext();
const { status } = await runSync(ctx, { full: process.argv.includes('--full') });
console.log(`\nSync finished: ${status}`);
process.exit(status === 'failed' ? 1 : 0);
