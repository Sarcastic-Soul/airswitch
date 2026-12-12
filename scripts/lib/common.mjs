import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, apiKeyFrom } from '../../src/shared/env.js';

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RECORDINGS_DIR = join(APP_DIR, 'recordings');

/** Load the key from app/.env (or the environment) or exit with a clear message. */
export async function requireApiKey() {
  const key = apiKeyFrom(await loadEnv(APP_DIR));
  if (!key) {
    console.error('No API key. Paste it into app/.env as SMARTSPECTRA_API_KEY=... (see .env.example).');
    process.exit(2);
  }
  return key;
}

/**
 * Tiny flag parser: `--name value`, `--flag`, and positional args.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith('--')) {
        flags[name] = next;
        i++;
      } else {
        flags[name] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}
