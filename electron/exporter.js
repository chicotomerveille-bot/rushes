'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ffmpegPath } = require('./ffmpeg');

/** Export presets. `res` is the short side in pixels. */
const PRESETS = {
  '9:16': { '1080': [1080, 1920], '2160': [2160, 3840] },
  '4:5': { '1080': [1080, 1350], '2160': [2160, 2700] },
  '1:1': { '1080': [1080, 1080], '2160': [2160, 2160] },
  '16:9': { '1080': [1920, 1080], '2160': [3840, 2160] },
};

const QUALITY = {
  draft: { preset: 'veryfast', crf: 26 },
  standard: { preset: 'medium', crf: 21 },
  high: { preset: 'slow', crf: 17 },
};

function dimensions(ratio, res) {
  const row = PRESETS[ratio];
  if (!row) throw new Error(`Format inconnu: ${ratio}`);
  const dims = row[res] || row['1080'];
  return dims;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round3(value) {
  return Math.max(0, value).toFixed(3);
}

/** Validates and normalises a clip coming from the renderer. */
function normaliseClip(clip, index) {
  const source = String(clip?.path || '');
  if (!source) throw new Error(`Plan ${index + 1}: chemin manquant`);
  if (!fs.existsSync(source)) throw new Error(`Fichier introuvable: ${source}`);

  const fileDuration = num(clip.fileDuration) > 0 ? num(clip.fileDuration) : null;
  let start = Math.max(0, num(clip.in, 0));
  let end = num(clip.out, 0);

  if (fileDuration) {
    start = Math.min(start, fileDuration);
    end = Math.min(end || fileDuration, fileDuration);
  }
  const duration = end - start;
  if (!(duration > 0.05)) {
    throw new Error(`Plan ${index + 1}: la duree de coupe est trop courte`);
  }

  return { path: path.resolve(source), start, duration, hasAudio: Boolean(clip.hasAudio) };
}

function buildFilter(clips, width, height, fps) {
  const parts = [];
  const pairs = [];

  clips.forEach((clip, i) => {
    const dur = round3(clip.duration);
    parts.push(
      `[${i}:v]setpts=PTS-STARTPTS,` +
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height},setsar=1,fps=${fps},settb=AVTB,format=yuv420p[v${i}]`,
    );

    if (clip.hasAudio) {
      parts.push(
        `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,` +
        `aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad=whole_dur=${dur},atrim=duration=${dur}[a${i}]`,
      );
    } else {
      parts.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,` +
        `atrim=duration=${dur},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp[a${i}]`,
      );
    }
    pairs.push(`[v${i}][a${i}]`);
  });

  parts.push(`${pairs.join('')}concat=n=${clips.length}:v=1:a=1[vout][aout]`);
  return parts.join(';');
}

function buildArgs({ clips, ratio, res, fps, quality, outPath }) {
  const [width, height] = dimensions(ratio, res);
  const q = QUALITY[quality] || QUALITY.standard;
  const rate = Math.round(num(fps, 30)) || 30;

  const inputArgs = [];
  for (const clip of clips) {
    inputArgs.push('-ss', round3(clip.start), '-t', round3(clip.duration), '-i', clip.path);
  }

  const args = [
    '-hide_banner',
    '-y',
    ...inputArgs,
    '-filter_complex', buildFilter(clips, width, height, rate),
    '-map', '[vout]',
    '-map', '[aout]',
    '-c:v', 'libx264',
    '-preset', q.preset,
    '-crf', String(q.crf),
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-movflags', '+faststart',
    '-max_muxing_queue_size', '1024',
    '-progress', 'pipe:1',
    '-nostats',
    outPath,
  ];

  return { args, width, height, fps: rate };
}

function parseProgress(line, totalSeconds) {
  const match = /^out_time_us=(\d+)/.exec(line.trim());
  if (!match) return null;
  const seconds = Number(match[1]) / 1_000_000;
  if (!totalSeconds) return { seconds, percent: 0 };
  return { seconds, percent: Math.min(100, (seconds / totalSeconds) * 100) };
}

/**
 * Runs an export. Resolves with { ok, outPath } or rejects with an Error.
 * `onProgress({ percent, seconds, total })` fires while encoding.
 */
function exportTimeline(options, onProgress = () => {}) {
  const bin = ffmpegPath();
  if (!bin) return Promise.reject(new Error('ffmpeg est introuvable. Installez-le ou definissez RUSHES_FFMPEG_DIR.'));

  const rawClips = Array.isArray(options?.clips) ? options.clips : [];
  if (!rawClips.length) return Promise.reject(new Error('Aucun plan a exporter'));

  let clips;
  try {
    clips = rawClips.map(normaliseClip);
  } catch (err) {
    return Promise.reject(err);
  }

  const outPath = path.resolve(String(options.outPath || ''));
  if (!options.outPath) return Promise.reject(new Error('Chemin de sortie manquant'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const total = clips.reduce((sum, c) => sum + c.duration, 0);
  const { args, width, height, fps } = buildArgs({ ...options, clips, outPath });

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let tail = '';
    let lastPercent = 0;
    let cancelled = false;

    onProgress({ percent: 0, seconds: 0, total });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        const step = parseProgress(line, total);
        if (step && step.percent >= lastPercent) {
          lastPercent = step.percent;
          onProgress({ ...step, total });
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      tail = (tail + chunk).slice(-4000);
    });

    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      child.kill();
      setTimeout(() => fs.rm(outPath, { force: true }, () => {}), 300);
    };
    activeProcesses.add(cancel);

    child.on('error', (err) => {
      activeProcesses.delete(cancel);
      reject(err);
    });

    child.on('close', (code, signal) => {
      activeProcesses.delete(cancel);
      if (cancelled || signal) {
        return reject(new Error('Export annule'));
      }
      if (code !== 0) {
        return reject(new Error(summariseError(tail) || `ffmpeg a echoue (code ${code})`));
      }
      onProgress({ percent: 100, seconds: total, total });
      resolve({ ok: true, outPath, width, height, fps, duration: total });
    });
  });
}

function summariseError(tail) {
  const lines = tail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const meaningful = lines.filter((l) => /error|invalid|not found|no such|failed|cannot|unable/i.test(l));
  const picked = (meaningful.length ? meaningful : lines).slice(-3);
  return picked.join(' | ');
}

const activeProcesses = new Set();

function cancelAll() {
  for (const cancel of [...activeProcesses]) cancel();
}

module.exports = { exportTimeline, buildArgs, dimensions, cancelAll, PRESETS, QUALITY };
