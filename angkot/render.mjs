// Render Angkot Terakhir Part 1: puppeteer-core + Chrome sistem.
// node render.mjs preview  -> stills + klip 5 detik
// node render.mjs full --workers=2 -> MP4 penuh 45 dtk 60fps
import puppeteer from 'puppeteer-core';
import {mkdirSync, existsSync} from 'fs';
import {dirname, join} from 'path';
import {fileURLToPath} from 'url';
import {execFileSync, spawn} from 'child_process';

const root = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'full';
const workers = parseInt((process.argv.find(a => a.startsWith('--workers=')) || '--workers=2').split('=')[1], 10);
const FPS = 60, DUR = 45, FRAMES = FPS * DUR;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';

async function renderChunk(start, end, outDir) {
  const browser = await puppeteer.launch({
    executablePath: chrome, headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars',
           '--force-color-profile=srgb', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({width: 1080, height: 1920, deviceScaleFactor: 1});
  page.on('pageerror', e => console.error('PAGEERROR', e.message));
  await page.goto('file://' + join(root, 'src', 'scene-part1.html'),
    {waitUntil: 'load', timeout: 60000});
  await page.waitForFunction(() => window.PLATE_META && window.renderFrame, {timeout: 30000});
  await page.evaluate(() => document.fonts.ready);
  for (let f = start; f < end; f++) {
    await page.evaluate(fr => window.renderFrame(fr), f);
    await page.screenshot({
      path: join(outDir, `frame-${String(f).padStart(5, '0')}.jpg`),
      type: 'jpeg', quality: 90});
    if (f % 300 === 0) console.log(`chunk ${start}-${end} at ${f}`);
  }
  await browser.close();
}

async function renderStills(times, outDir) {
  const browser = await puppeteer.launch({
    executablePath: chrome, headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars',
           '--force-color-profile=srgb', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({width: 1080, height: 1920, deviceScaleFactor: 1});
  page.on('pageerror', e => console.error('PAGEERROR', e.message));
  await page.goto('file://' + join(root, 'src', 'scene-part1.html'),
    {waitUntil: 'load', timeout: 60000});
  await page.waitForFunction(() => window.renderFrame, {timeout: 30000});
  await page.evaluate(() => document.fonts.ready);
  for (const t of times) {
    await page.evaluate(fr => window.renderFrame(fr), Math.round(t * FPS));
    await page.screenshot({path: join(outDir, `still-t${t}.png`), type: 'png'});
    console.log('still', t);
  }
  await browser.close();
}

const t0 = Date.now();
if (mode === 'chunk') {
  const a = parseInt(process.argv[3], 10), b = parseInt(process.argv[4], 10);
  const frameDir = join(root, 'frames');
  mkdirSync(frameDir, {recursive: true});
  await renderChunk(a, b, frameDir);
  console.log(`CHUNK ${a}-${b} s=${((Date.now() - t0) / 1000).toFixed(1)}`);
  process.exit(0);
}
mkdirSync(join(root, 'out'), {recursive: true});
if (mode === 'preview') {
  const stillDir = join(root, 'out', 'stills');
  mkdirSync(stillDir, {recursive: true});
  await renderStills([1.5, 4.6, 7.0, 15.0, 24.0, 29.5, 33.5, 38.6, 41.5], stillDir);
  const frameDir = join(root, 'frames-preview');
  mkdirSync(frameDir, {recursive: true});
  await renderChunk(0, FPS * 5, frameDir);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS),
    '-i', join(frameDir, 'frame-%05d.jpg'),
    '-i', join(root, 'audio', 'mix-final.wav'),
    '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-shortest',
    join(root, 'out', 'preview-5s.mp4')]);
} else {
  const stillDir = join(root, 'out', 'stills');
  mkdirSync(stillDir, {recursive: true});
  await renderStills([1.5, 4.6, 7.0, 15.0, 24.0, 29.5, 33.5, 38.6, 41.5], stillDir);
  const frameDir = join(root, 'frames');
  mkdirSync(frameDir, {recursive: true});
  const chunk = Math.ceil(FRAMES / workers);
  const jobs = [];
  for (let w = 0; w < workers; w++) {
    const a = w * chunk, b = Math.min(FRAMES, a + chunk);
    if (a >= b) break;
    jobs.push(new Promise((res, rej) => {
      const p = spawn(process.execPath,
        [fileURLToPath(import.meta.url), 'chunk', String(a), String(b)],
        {stdio: 'inherit'});
      p.on('exit', c => c === 0 ? res() : rej(new Error('chunk exit ' + c)));
    }));
  }
  await Promise.all(jobs);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS),
    '-i', join(frameDir, 'frame-%05d.jpg'),
    '-i', join(root, 'audio', 'mix-final.wav'),
    '-t', String(DUR), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart', join(root, 'out', 'part1.mp4')]);
}
console.log(`RENDER mode=${mode} s=${((Date.now() - t0) / 1000).toFixed(1)}`);
