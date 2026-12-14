'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ffmpeg = require('./ffmpeg');
const media = require('./media');
const exporter = require('./exporter');

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mts', 'm2ts', '3gp'];
const MAX_INGEST = 60;

let mainWindow = null;

function thumbsDir() {
  const dir = path.join(app.getPath('userData'), 'thumbs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function thumbPathFor(file) {
  const stat = fs.statSync(file);
  const key = crypto.createHash('sha1').update(`${file}|${stat.size}|${stat.mtimeMs}`).digest('hex').slice(0, 16);
  return path.join(thumbsDir(), `${key}.jpg`);
}

async function ingest(file) {
  const info = await media.probe(file);
  let thumb = null;
  const dest = thumbPathFor(info.path);
  if (!fs.existsSync(dest)) {
    try {
      await media.thumbnail(info.path, dest, Math.min(1, info.duration / 2));
    } catch {
      /* a missing poster frame is not fatal */
    }
  }
  if (fs.existsSync(dest)) thumb = pathToFileURL(dest).href;

  return {
    id: crypto.randomUUID(),
    ...info,
    thumb,
    in: 0,
    out: Number(info.duration.toFixed(3)),
  };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1040,
    minHeight: 660,
    backgroundColor: '#0b0b0e',
    show: false,
    autoHideMenuBar: true,
    title: 'Rushes',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

app.whenReady().then(() => {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    ffmpeg: ffmpeg.ffmpegPath(),
    ffmpegVersion: ffmpeg.version(),
    ffprobe: ffmpeg.ffprobePath(),
    presets: exporter.PRESETS,
    quality: Object.keys(exporter.QUALITY),
  }));

  ipcMain.handle('media:pick', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Ajouter des videos',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Videos', extensions: VIDEO_EXTENSIONS }],
    });
    if (result.canceled) return { clips: [], errors: [], cancelled: true };
    return ingestPaths(result.filePaths);
  });

  ipcMain.handle('media:ingest', (_event, paths) => ingestPaths(Array.isArray(paths) ? paths : []));

  ipcMain.handle('export:run', async (event, payload) => {
    const clips = Array.isArray(payload?.clips) ? payload.clips : [];
    if (!clips.length) return { ok: false, error: 'Aucun plan a exporter' };

    // Escape hatch for scripted runs: skip the native save dialog.
    let target = process.env.RUSHES_EXPORT_PATH ? path.resolve(process.env.RUSHES_EXPORT_PATH) : null;

    if (!target) {
      const suggested = `rushes-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.mp4`;
      const save = await dialog.showSaveDialog(mainWindow, {
        title: 'Exporter la video',
        defaultPath: path.join(app.getPath('videos'), suggested),
        filters: [{ name: 'MP4 (H.264)', extensions: ['mp4'] }],
      });
      if (save.canceled || !save.filePath) return { ok: false, cancelled: true };
      target = save.filePath;
    }

    const sender = event.sender;
    try {
      const result = await exporter.exportTimeline(
        { ...payload, outPath: target },
        (progress) => {
          if (!sender.isDestroyed()) sender.send('export:progress', progress);
        },
      );
      return { ...result, outPath: target };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('export:cancel', () => {
    exporter.cancelAll();
    return true;
  });

  ipcMain.handle('shell:reveal', (_event, target) => {
    if (typeof target === 'string' && fs.existsSync(target)) shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle('fs:exists', (_event, target) => {
    try {
      return typeof target === 'string' && fs.existsSync(target);
    } catch {
      return false;
    }
  });

  ipcMain.handle('file:url', (_event, target) => (typeof target === 'string' ? pathToFileURL(target).href : null));

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

async function ingestPaths(paths) {
  const clips = [];
  const errors = [];
  for (const file of paths.slice(0, MAX_INGEST)) {
    try {
      clips.push(await ingest(file));
    } catch (error) {
      errors.push({ file: path.basename(file), message: error.message });
    }
  }
  return { clips, errors };
}

app.on('window-all-closed', () => {
  exporter.cancelAll();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => exporter.cancelAll());
