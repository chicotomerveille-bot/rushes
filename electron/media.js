'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { ffprobePath, ffmpegPath } = require('./ffmpeg');

function runProbe(file) {
  const bin = ffprobePath();
  if (!bin) return Promise.reject(new Error('ffprobe introuvable'));
  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      file,
    ];
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `ffprobe a echoue (${code})`));
      try {
        resolve(JSON.parse(stdout));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function parseRate(value) {
  if (!value || typeof value !== 'string') return 0;
  const [num, den] = value.split('/').map(Number);
  if (!den) return Number(num) || 0;
  return num / den;
}

/** Normalises an ffprobe dump into what the UI needs. */
async function probe(file) {
  const data = await runProbe(file);
  const streams = data.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === 'audio');
  if (!video) throw new Error('Aucune piste video dans ce fichier');

  const duration = Number(data.format?.duration || video.duration || 0);
  const rotation = Number(video.tags?.rotate || 0) || rotationFromSideData(video);
  const portrait = Math.abs(rotation) % 180 === 90;

  return {
    path: path.resolve(file),
    name: path.basename(file),
    duration: Math.max(0, duration),
    width: portrait ? video.height : video.width,
    height: portrait ? video.width : video.height,
    fps: parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate) || 0,
    hasAudio: Boolean(audio),
    videoCodec: video.codec_name || null,
    audioCodec: audio?.codec_name || null,
    size: Number(data.format?.size || 0),
  };
}

function rotationFromSideData(video) {
  const side = (video.side_data_list || []).find((s) => s.rotation !== undefined);
  return side ? Number(side.rotation) : 0;
}

/** Writes a single JPEG poster frame to `dest`. */
function thumbnail(file, dest, atSeconds) {
  const bin = ffmpegPath();
  if (!bin) return Promise.reject(new Error('ffmpeg introuvable'));
  return new Promise((resolve, reject) => {
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', String(atSeconds),
      '-i', file,
      '-frames:v', '1',
      '-vf', 'scale=320:-2',
      '-q:v', '4',
      dest,
    ];
    const child = spawn(bin, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(dest) : reject(new Error(stderr.trim() || 'thumbnail failed'))));
  });
}

module.exports = { probe, thumbnail };
