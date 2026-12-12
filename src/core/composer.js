// The message being built, plus simple word prediction. Pure functions on strings.

import { WORDS } from './words.js';

const PUNCT = new Set(['.', ',', '?', '!']);

/** Collapse spaces and trim the start. */
const tidy = (text) => text.replace(/\s+/g, ' ').replace(/^\s+/, '');

/**
 * Append a word or phrase, with a space after it.
 * @param {string} text
 * @param {string} words
 */
export function appendWords(text, words) {
  const base = text && !text.endsWith(' ') ? `${text} ` : text;
  return tidy(`${base}${words} `);
}

/**
 * Append one character from the letter board. ' ' is a space; punctuation sticks to the word.
 * @param {string} text
 * @param {string} ch
 */
export function appendChar(text, ch) {
  if (ch === ' ') return text.endsWith(' ') || !text ? text : `${text} `;
  if (PUNCT.has(ch)) return `${text.trimEnd()}${ch} `;
  return tidy(text + ch.toLowerCase());
}

/** The partly typed word at the end, or '' after a space. @param {string} text */
export const currentPrefix = (text) => (text.endsWith(' ') ? '' : (text.split(' ').at(-1) ?? ''));

/**
 * Replace the partly typed word with a full word.
 * @param {string} text
 * @param {string} word
 */
export function completeWord(text, word) {
  const prefix = currentPrefix(text);
  return appendWords(text.slice(0, text.length - prefix.length), word);
}

/** Remove the last character (and a trailing space with it). @param {string} text */
export const deleteChar = (text) => text.trimEnd().slice(0, -1);

/** Remove the last word or phrase piece. @param {string} text */
export function deleteWord(text) {
  const parts = text.trimEnd().split(' ');
  parts.pop();
  return parts.length ? `${parts.join(' ')} ` : '';
}

/**
 * Up to `n` words that start with the current prefix, most common first.
 * With no prefix, suggests common next words.
 * @param {string} text
 * @param {number} [n=4]
 * @param {readonly string[]} [words]
 */
export function predict(text, n = 4, words = WORDS) {
  const prefix = currentPrefix(text).toLowerCase().replace(/[^a-z']/g, '');
  if (!prefix) {
    const last = text.trim().split(' ').at(-1)?.toLowerCase() ?? '';
    const starters = text.trim() === '' || /[.?!]$/.test(last) ? ['i', 'please', 'can', 'thank'] : ['the', 'to', 'some', 'you'];
    return starters.slice(0, n);
  }
  const out = [];
  for (const w of words) {
    if (w.startsWith(prefix) && w !== prefix) out.push(w);
    if (out.length === n) break;
  }
  return out;
}

/** Text ready to speak: "i" becomes "I", first letter capitalised. @param {string} text */
export function forSpeech(text) {
  const t = text.trim().replace(/\bi\b/g, 'I');
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/**
 * Undo history for the message: keeps earlier versions so the last change (a word,
 * a letter, even Clear) can be taken back with one choice.
 * @param {number} [limit=50]
 */
export function createUndo(limit = 50) {
  /** @type {string[]} */
  const stack = [];
  return {
    /** Remember the message as it was before a change. @param {string} before */
    push(before) {
      stack.push(before);
      if (stack.length > limit) stack.shift();
    },
    /** The message before the last change, or null if there is nothing to undo. */
    pop: () => stack.pop() ?? null,
    get size() {
      return stack.length;
    },
  };
}
