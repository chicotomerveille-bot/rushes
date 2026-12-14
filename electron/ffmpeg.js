'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const EXE = process.platform === 'win32' ? '.exe' : '';

/** Locations we probe, in order, on top of PATH. */
function candidates(name) {
  const list = [];
  if (process.env.RUSHES_FFMPEG_DIR) {
    list.push(path.join(process.env.RUSHES_FFMPEG_DIR, name + EXE));
  }
  // Bundled next to the app (portable build) then the repo, then PATH.
  list.push(path.join(process.resourcesPath || '', 'ffmpeg', name + EXE));
  list.push(path.join(__dirname, '..', 'vendor', 'ffmpeg', name + EXE));
  return list;
}

function fromPath(name) {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    return first || null;
  } catch {
    return null;
  }
}

const cache = new Map();

function resolveTool(name) {
  if (cache.has(name)) return cache.get(name);
  let found = null;
  for (const candidate of candidates(name)) {
    if (candidate && fs.existsSync(candidate)) {
      found = candidate;
      break;
    }
  }
  if (!found) {
    const onPath = fromPath(name);
    if (onPath) found = onPath;
  }
  cache.set(name, found);
  return found;
}

function ffmpegPath() {
  return resolveTool('ffmpeg');
}

function ffprobePath() {
  const direct = resolveTool('ffprobe');
  if (direct) return direct;
  // Some minimal installs ship ffmpeg only; ffprobe normally sits beside it.
  const ffmpeg = ffmpegPath();
  if (ffmpeg) {
    const sibling = path.join(path.dirname(ffmpeg), 'ffprobe' + EXE);
    if (fs.existsSync(sibling)) return sibling;
  }
  return null;
}

function version() {
  const bin = ffmpegPath();
  if (!bin) return null;
  try {
    const out = execFileSync(bin, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const match = /ffmpeg version\s+(\d+(?:\.\d+)+)/i.exec(out);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

module.exports = { ffmpegPath, ffprobePath, version };
