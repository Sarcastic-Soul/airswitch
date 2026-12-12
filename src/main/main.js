// Electron main process: window, camera permission, API key, session-log files.
import { app, BrowserWindow, ipcMain, powerSaveBlocker, session } from 'electron';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, apiKeyFrom } from '../shared/env.js';

const require = createRequire(import.meta.url);
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(APP_DIR, 'dist');
const RECORDINGS = join(APP_DIR, 'recordings');
const DEBUG = process.argv.includes('--debug');

// Let Chromium's speechSynthesis use speech-dispatcher voices on Linux.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-speech-dispatcher');

/** @type {Map<number, import('node:fs').WriteStream>} open session logs */
const logs = new Map();
let nextLogId = 1;

// While the switch is on, keep the screen awake: a laptop that dims or sleeps would
// silently stop the board in the middle of a conversation.
let awakeId = -1;

function registerIpc() {
  ipcMain.handle('keep-awake', (_event, on) => {
    if (on && awakeId < 0) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && awakeId >= 0) {
      powerSaveBlocker.stop(awakeId);
      awakeId = -1;
    }
    return awakeId >= 0;
  });

  ipcMain.handle('config:get', async () => {
    const apiKey = apiKeyFrom(await loadEnv(APP_DIR));
    return { apiKey, hasKey: !!apiKey, recordingsDir: RECORDINGS };
  });

  // Fallback speech when the page has no voices (Linux without Chromium voices).
  // Arguments go straight to the program (no shell); leading dashes are stripped so
  // text can never be read as an option.
  ipcMain.handle('speak', async (_event, text) => {
    if (process.platform !== 'linux' || typeof text !== 'string') return false;
    const clean = text.replace(/[\r\n]+/g, ' ').replace(/^[\s-]+/, '').slice(0, 400);
    if (!clean) return false;
    return new Promise((done) => {
      execFile('spd-say', ['-C'], () => {
        execFile('spd-say', [clean], (err) => done(!err));
      });
    });
  });

  // Session logs hold metrics only (never video). Opened only when the user ticks the box.
  ipcMain.handle('log:open', async () => {
    await mkdir(RECORDINGS, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\..+$/, '');
    const path = join(RECORDINGS, `live-${stamp}.jsonl`);
    const id = nextLogId++;
    logs.set(id, createWriteStream(path, { flags: 'a' }));
    return { id, path };
  });
  ipcMain.on('log:append', (_event, id, text) => {
    if (typeof text === 'string') logs.get(id)?.write(text);
  });
  ipcMain.handle('log:close', async (_event, id) => {
    const stream = logs.get(id);
    logs.delete(id);
    if (stream) await new Promise((done) => stream.end(done));
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#f6f4ef',
    title: 'AirSwitch',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(DIST, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  bindSmartSpectraIpc(win);
  win.loadFile(join(DIST, 'index.html'));
  if (DEBUG) win.webContents.openDevTools({ mode: 'detach' });
  // Never let the window navigate away or open other windows.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

app.whenReady().then(() => {
  // Camera only, and only for our own bundled page.
  const allowMedia = (wc, permission, url) => permission === 'media' && (url || wc?.getURL() || '').startsWith('file://');
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(allowMedia(wc, permission, details?.requestingUrl)),
  );
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => allowMedia(wc, permission, origin));

  registerIpc();
  createWindow();
});

app.on('window-all-closed', async () => {
  await Promise.all([...logs.values()].map((s) => new Promise((done) => s.end(done))));
  logs.clear();
  app.quit();
});
