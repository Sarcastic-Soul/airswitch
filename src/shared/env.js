import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Parse simple KEY=VALUE lines. Ignores blanks and # comments, strips matching quotes.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Read `<dir>/.env` if it exists. Real environment variables win over the file.
 * @param {string} dir
 * @returns {Promise<Record<string, string>>}
 */
export async function loadEnv(dir) {
  let fromFile = {};
  try {
    fromFile = parseEnv(await readFile(join(dir, '.env'), 'utf8'));
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const merged = { ...fromFile };
  for (const key of Object.keys(fromFile)) {
    if (process.env[key]) merged[key] = process.env[key];
  }
  if (process.env.SMARTSPECTRA_API_KEY) merged.SMARTSPECTRA_API_KEY = process.env.SMARTSPECTRA_API_KEY;
  return merged;
}

/**
 * The API key, or null when it is missing or still empty.
 * @param {Record<string, string>} env
 */
export function apiKeyFrom(env) {
  const key = env.SMARTSPECTRA_API_KEY?.trim();
  return key ? key : null;
}
