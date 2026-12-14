/**
 * Smoke test: boots the real Electron window, drives the UI with two generated
 * clips, exports a file for real and captures screenshots in test/tmp/.
 *
 * Run with: node scripts/smoke.mjs
 */
import { _electron as electron } from 'playwright';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'test', 'tmp');
fs.mkdirSync(tmp, { recursive: true });

function clip(name, size, seconds, audio) {
  const out = path.join(tmp, name);
  if (fs.existsSync(out)) return out;
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${seconds}`,
  ];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p');
  if (audio) args.push('-c:a', 'aac', '-shortest');
  args.push(out);
  const result = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return out;
}

function probe(file) {
  const result = spawnSync('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

const a = clip('ui-a.mp4', '640x360', '3', true);
const b = clip('ui-b.mp4', '1080x1920', '2', false);
const exportPath = path.join(tmp, 'smoke-export.mp4');
fs.rmSync(exportPath, { force: true });

/** Hard stop: a hung GL context must not block a run forever. */
const bail = setTimeout(() => {
  console.error('TIMEOUT: le smoke test a depasse 150 s');
  process.exit(2);
}, 150_000);

const app = await electron.launch({
  // Set RUSHES_EXE to smoke-test a packaged build (dist/win-unpacked/Rushes.exe).
  ...(process.env.RUSHES_EXE
    ? { executablePath: path.resolve(process.env.RUSHES_EXE) }
    : { args: ['.'], cwd: root }),
  env: { ...process.env, RUSHES_EXPORT_PATH: exportPath },
});
const win = await app.firstWindow();

const errors = [];
win.on('pageerror', (err) => errors.push(String(err)));
win.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

await win.waitForSelector('#clip-list');
await win.evaluate(() => localStorage.clear());
await win.reload();
await win.waitForSelector('#clip-list');
await win.screenshot({ path: path.join(tmp, 'ui-empty.png') });

// Feed the store directly: native file dialogs can't be scripted.
await win.evaluate(async (clips) => {
  const result = await window.api.ingest(clips);
  window.Rushes.store.addClips(result.clips);
}, [a, b]);

await win.waitForSelector('.clip');
await win.waitForTimeout(1200);
await win.screenshot({ path: path.join(tmp, 'ui-loaded.png') });

const state = await win.evaluate(() => {
  const s = window.Rushes.store.get();
  const frame = document.getElementById('frame');
  const video = document.getElementById('preview');
  return {
    clips: s.clips.length,
    selected: Boolean(s.selectedId),
    rows: document.querySelectorAll('.clip').length,
    total: window.Rushes.store.total(),
    frame: { w: frame.style.width, h: frame.style.height, empty: frame.classList.contains('is-empty') },
    video: { src: Boolean(video.getAttribute('src')), ready: video.readyState, duration: video.duration },
    exportEnabled: !document.getElementById('export-btn').disabled,
  };
});

// Trim the first clip to prove the inspector drives the store.
await win.click('.clip');
await win.locator('#out-range').evaluate((input) => {
  input.value = '1.5';
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
// Force a decoded frame so the screenshot isn't black.
await win.locator('#preview').evaluate((video) => { video.currentTime = 0.4; });
await win.waitForTimeout(900);
const trimmed = await win.evaluate(() => window.Rushes.store.total());
await win.screenshot({ path: path.join(tmp, 'ui-trimmed.png') });

// Real export through IPC + FFmpeg.
await win.click('#export-btn');
await win.waitForFunction(
  () => {
    const status = document.getElementById('status');
    return status.classList.contains('ok') || status.classList.contains('error');
  },
  null,
  { timeout: 120_000 },
);
const status = await win.textContent('#status');
const exported = fs.existsSync(exportPath) ? fs.statSync(exportPath) : null;
const output = exported
  ? (() => {
      const data = probe(exportPath);
      const video = data.streams.find((s) => s.codec_type === 'video');
      return {
        bytes: exported.size,
        width: video.width,
        height: video.height,
        duration: Number(data.format.duration),
        hasAudio: data.streams.some((s) => s.codec_type === 'audio'),
      };
    })()
  : null;

await win.screenshot({ path: path.join(tmp, 'ui-exported.png') });

console.log(JSON.stringify({ state, trimmed, status, output, errors }, null, 2));
clearTimeout(bail);
await app.close();

if (errors.length || !output) process.exitCode = 1;
