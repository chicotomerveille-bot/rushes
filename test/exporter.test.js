'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { exportTimeline, buildArgs, dimensions } = require('../electron/exporter');
const { ffmpegPath, ffprobePath } = require('../electron/ffmpeg');

const TMP = path.join(__dirname, 'tmp');
const FFMPEG = ffmpegPath();

function run(args) {
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    throw new Error(`ffmpeg a echoue: ${result.stderr}`);
  }
  return result;
}

function probe(file) {
  const result = spawnSync(ffprobePath(), [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ], { encoding: 'utf8', windowsHide: true });
  return JSON.parse(result.stdout);
}

test.before(() => {
  if (!FFMPEG) throw new Error('ffmpeg introuvable, test impossible');
  fs.mkdirSync(TMP, { recursive: true });

  run([
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2.5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=2.5',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    path.join(TMP, 'a.mp4'),
  ]);

  // Second clip is silent: exercises the anullsrc branch of the filter graph.
  run([
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=25:duration=1.5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    path.join(TMP, 'b.mp4'),
  ]);
});

test('dimensions follow the preset table', () => {
  assert.deepEqual(dimensions('9:16', '1080'), [1080, 1920]);
  assert.deepEqual(dimensions('9:16', '2160'), [2160, 3840]);
  assert.deepEqual(dimensions('16:9', '1080'), [1920, 1080]);
});

test('buildArgs normalises every clip to the target raster', () => {
  const { args, width, height, fps } = buildArgs({
    clips: [
      { path: path.join(TMP, 'a.mp4'), start: 0.2, duration: 2, hasAudio: true },
      { path: path.join(TMP, 'b.mp4'), start: 0, duration: 1.5, hasAudio: false },
    ],
    ratio: '9:16',
    res: '1080',
    fps: 30,
    quality: 'draft',
    outPath: path.join(TMP, 'out.mp4'),
  });

  assert.equal(width, 1080);
  assert.equal(height, 1920);
  assert.equal(fps, 30);

  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /\[1:v\].*?scale=1080:1920:force_original_aspect_ratio=increase/);
  assert.match(graph, /anullsrc=channel_layout=stereo:sample_rate=48000/);
  assert.match(graph, /concat=n=2:v=1:a=1/);
  assert.equal(args[args.indexOf('-map') + 1], '[vout]');
});

test('exportTimeline renders a real mp4 with the expected length', async () => {
  const outPath = path.join(TMP, 'rendered.mp4');
  fs.rmSync(outPath, { force: true });

  const progress = [];
  const result = await exportTimeline(
    {
      ratio: '9:16',
      res: '1080',
      fps: 30,
      quality: 'draft',
      outPath,
      clips: [
        { path: path.join(TMP, 'a.mp4'), in: 0.2, out: 2.2, fileDuration: 2.5, hasAudio: true },
        { path: path.join(TMP, 'b.mp4'), in: 0, out: 1.5, fileDuration: 1.5, hasAudio: false },
      ],
    },
    (step) => progress.push(step.percent),
  );

  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(outPath), 'fichier de sortie cree');
  assert.ok(progress.length > 0, 'la progression a ete rapportee');
  assert.equal(progress[progress.length - 1], 100);

  const data = probe(outPath);
  const video = data.streams.find((s) => s.codec_type === 'video');
  const audio = data.streams.find((s) => s.codec_type === 'audio');

  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.ok(audio, 'une piste audio est presente');
  assert.ok(Math.abs(Number(data.format.duration) - 3.5) < 0.2, `duree ~3.5s, obtenu ${data.format.duration}`);
});

test('exportTimeline rejects an empty timeline', async () => {
  await assert.rejects(
    exportTimeline({ clips: [], outPath: path.join(TMP, 'nope.mp4') }),
    /Aucun plan/,
  );
});

test('exportTimeline rejects a missing source file', async () => {
  await assert.rejects(
    exportTimeline({
      ratio: '9:16', res: '1080', fps: 30, quality: 'draft',
      outPath: path.join(TMP, 'nope.mp4'),
      clips: [{ path: path.join(TMP, 'absent.mp4'), in: 0, out: 1, hasAudio: true }],
    }),
    /introuvable/,
  );
});
