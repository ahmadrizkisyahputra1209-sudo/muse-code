// render-codespace.mjs — benchmark + render Klip bean-head v5 di GitHub Codespaces (Linux).
//   node render-codespace.mjs check
//   node render-codespace.mjs benchmark        60 frame tersebar, cetak dtk/frame + renderer WebGL
//   node render-codespace.mjs full [--workers=4] render 852 frame paralel + encode ffmpeg
//   node render-codespace.mjs worker --start=0 --end=426 --outdir=frames --worker=1
// Semua path relatif folder paket ini (di Codespaces: /workspaces/<repo>).
import puppeteer from 'puppeteer-core';
import {execFileSync, spawn} from 'child_process';
import {existsSync, mkdirSync, readdirSync, rmSync, statSync} from 'fs';
import os from 'os';
import {dirname, join, resolve} from 'path';
import {fileURLToPath, pathToFileURL} from 'url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'check';
const args = {};
for (const a of process.argv.slice(3)) {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) args[m[1]] = m[2] ?? '1';
}
const SCENE = join(ROOT, 'src', 'scene-v5.html');
const AUDIO = join(ROOT, 'audio', 'mix-v4-norm.wav');

// PENTING (error nyata Colab 26 Des 2026): /usr/bin/chromium-browser di
// Ubuntu Colab hanya STUB snap ("requires the chromium snap to be
// installed") — apt install chromium TIDAK menghasilkan browser yang bisa
// jalan. Jadi: Google Chrome resmi didahulukan, chromium-browser stub
// diabaikan, dan setiap kandidat diverifikasi --version dulu.
function puppeteerCacheChromes() {
  const roots = [join(ROOT, '.cache', 'puppeteer'),
    join(os.homedir(), '.cache', 'puppeteer')];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 6 || !existsSync(dir)) return;
    for (const e of readdirSync(dir, {withFileTypes: true})) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name === 'chrome' || e.name === 'headless_shell') found.push(p);
    }
  };
  for (const r of roots) walk(r, 0);
  return found;
}
let chromeCache; // {path, version} | null, dihitung sekali
function findChrome() {
  if (chromeCache !== undefined) return chromeCache;
  const cands = [process.env.CHROME, '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome',
    ...puppeteerCacheChromes(), '/usr/bin/chromium'].filter(Boolean);
  // /usr/bin/chromium-browser SENGAJA tidak masuk daftar: stub snap.
  for (const p of cands) {
    if (!existsSync(p)) continue;
    try {
      const v = execFileSync(p, ['--version'], {timeout: 15000}).toString().trim();
      if (/snap/i.test(v) || !/chrome|chromium/i.test(v)) {
        console.error(`Chrome kandidat ${p} ditolak: --version = "${v}"`);
        continue;
      }
      chromeCache = {path: p, version: v};
      return chromeCache;
    } catch (e) {
      console.error(`Chrome kandidat ${p} gagal --version: ${e.message.split('\n')[0]}`);
    }
  }
  chromeCache = null;
  return chromeCache;
}
// Urutan: coba GPU beneran dulu, SwiftShader TERAKHIR dan ditandai jelas —
// benchmark harus jujur renderer apa yang kepakai.
// Error nyata Colab 26 Des 2026 (Chrome 159): PAGEERROR "Error creating
// WebGL context" — Chrome baru menolak software WebGL tanpa
// --enable-unsafe-swiftshader, dan mode EGL/ANGLE lama gagal diam-diam
// sampai scene three.js meledak. Jadi tiap mode sekarang diuji WebGL
// context NYATA di about:blank sebelum scene dibuka; mode yang context-
// nya null langsung gugur cepat, bukan nunggu timeout scene.
const ATTEMPTS = [
  {name: 'angle-gl-egl', flags: ['--use-gl=angle', '--use-angle=gl-egl', '--enable-gpu']},
  {name: 'egl', flags: ['--use-gl=egl', '--enable-gpu']},
  {name: 'angle-gl', flags: ['--use-gl=angle', '--use-angle=gl', '--enable-gpu']},
  {name: 'default-gpu', flags: ['--enable-gpu']},
  {name: 'swiftshader-webgl', flags: ['--use-gl=angle', '--use-angle=swiftshader-webgl',
    '--enable-unsafe-swiftshader']},
  {name: 'swiftshader-angle', flags: ['--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader']},
  {name: 'swiftshader-inprocess', flags: ['--use-angle=swiftshader-webgl',
    '--enable-unsafe-swiftshader', '--in-process-gpu']},
];

// Uji WebGL context beneran + renderer string di halaman kosong.
// Return {ok, kind, renderer}; ok=false kalau context null (mode gugur).
async function probeWebGL(page) {
  await page.goto('about:blank', {waitUntil: 'load', timeout: 30000});
  return page.evaluate(() => {
    for (const kind of ['webgl2', 'webgl']) {
      try {
        const gl = document.createElement('canvas').getContext(kind);
        if (!gl) continue;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = ext
          ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
          : String(gl.getParameter(gl.RENDERER));
        return {ok: true, kind, renderer};
      } catch { /* coba kind berikutnya */ }
    }
    return {ok: false, kind: null, renderer: null};
  });
}

async function openScene(workerId) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Google Chrome tidak ketemu / tidak lolos --version. ' +
    'Jangan apt install chromium (stub snap). Jalankan cell install Chrome resmi: ' +
    'wget dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb lalu apt-get install -y file .deb itu.');
  const chromePath = chrome.path;
  let lastErr;
  for (const att of ATTEMPTS) {
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: chromePath, headless: true, timeout: 60000,
        userDataDir: join(ROOT, 'temp', `chrome-${workerId}-${att.name}`),
        args: [...att.flags, '--no-sandbox', '--disable-gpu-sandbox',
          '--disable-dev-shm-usage',
          '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
          '--hide-scrollbars', '--force-color-profile=srgb', '--mute-audio',
          '--no-first-run', '--no-default-browser-check'],
      });
      const page = await browser.newPage();
      await page.setViewport({width: 1080, height: 1920, deviceScaleFactor: 1});
      // Probe dulu: context null = mode ini gugur, jangan buka scene.
      const probe = await probeWebGL(page);
      console.log(`[w${workerId}] probe mode=${att.name} webgl=${probe.kind || 'GAGAL'} renderer=${probe.renderer || '-'}`);
      if (!probe.ok) throw new Error(`WebGL context null di mode ${att.name}`);
      const gpu = probe.renderer;
      page.on('pageerror', (e) => console.error('PAGEERROR', e.message));
      await page.goto(pathToFileURL(SCENE).href, {waitUntil: 'load', timeout: 60000});
      await page.waitForFunction(() => window.PLATE_META && window.renderFrame, {timeout: 20000});
      await page.evaluate(() => document.fonts.ready);
      const meta = await page.evaluate(() => window.PLATE_META);
      console.log(`[w${workerId}] mode=${att.name} chrome=${chromePath}`);
      console.log(`[w${workerId}] META frames=${meta.FRAMES} fps=${meta.FPS} ${meta.W}x${meta.H}`);
      console.log(`[w${workerId}] Renderer WebGL: ${gpu}`);
      if (/swiftshader|software|llvmpipe/i.test(gpu)) {
        console.log(`[w${workerId}] PERINGATAN: WebGL SOFTWARE — GPU TIDAK kepakai Chromium (Codespaces memang tanpa GPU).`);
      }
      return {browser, page, meta, gpu, att: att.name};
    } catch (e) {
      lastErr = e;
      console.error(`[w${workerId}] mode ${att.name} gagal: ${e.message.split('\n')[0]}`);
      if (browser) await browser.close().catch(() => {});
    }
  }
  throw lastErr || new Error('semua mode Chromium gagal');
}

async function renderFrames(page, frames, outDir, workerId) {
  mkdirSync(outDir, {recursive: true});
  const t = Date.now(); let done = 0;
  for (const f of frames) {
    await page.evaluate((fr) => window.renderFrame(fr), f);
    await page.screenshot({path: join(outDir, `frame-${String(f).padStart(4, '0')}.jpg`),
      type: 'jpeg', quality: 90});
    if (++done % 30 === 0 || done === frames.length) {
      const el = (Date.now() - t) / 1000;
      console.log(`[w${workerId}] ${done}/${frames.length} frame ${el.toFixed(1)} dtk (${(el / done).toFixed(3)} dtk/frame)`);
    }
  }
  return (Date.now() - t) / 1000;
}

function run(cmd, cmdArgs) {
  return new Promise((res) => {
    const c = spawn(cmd, cmdArgs, {cwd: ROOT});
    let out = '';
    c.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    c.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
    c.on('error', (e) => res({code: -1, out, err: e.message}));
    c.on('close', (code) => res({code, out}));
  });
}
const runQuiet = (cmd, a) => new Promise((res) => {
  const c = spawn(cmd, a, {cwd: ROOT}); let out = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('error', (e) => res({code: -1, out})); c.on('close', (code) => res({code, out}));
});

async function check() {
  console.log('=== CEK SETUP CODESPACES ===');
  console.log('Folder :', ROOT);
  console.log('Node   :', process.version);
  console.log(`CPU/RAM: ${os.cpus()[0]?.model || '?'} x${os.cpus().length} thread / ${(os.totalmem() / 1e9).toFixed(1)} GB`);
  const chrome = findChrome();
  console.log('Chrome :', chrome ? `${chrome.path} (${chrome.version})`
    : 'TIDAK KETEMU / gagal --version — install Google Chrome resmi (.deb dl.google.com), JANGAN apt chromium (stub snap)');
  console.log('Scene  :', existsSync(SCENE) ? 'OK ' + SCENE : 'HILANG ' + SCENE);
  console.log('Audio  :', existsSync(AUDIO) ? 'OK ' + AUDIO : 'HILANG (video bisu)');
  const ff = await runQuiet('ffmpeg', ['-hide_banner', '-version']);
  console.log('ffmpeg :', ff.code === 0 ? ff.out.split('\n')[0] : 'TIDAK KETEMU — jalankan bash .devcontainer/setup.sh');
  if (ff.code === 0) {
    const enc = await runQuiet('ffmpeg', ['-hide_banner', '-encoders']);
    console.log('Encoder: h264_nvenc', /h264_nvenc/.test(enc.out) ? 'ADA' : 'tidak ada',
      '| libx264', /libx264/.test(enc.out) ? 'ADA' : 'tidak ada');
  }
  const {browser, gpu, att} = await openScene('cek');
  console.log(`Renderer WebGL terdeteksi: ${gpu} (mode ${att})`);
  await browser.close();
}

async function benchmark() {
  const t0 = Date.now();
  const {browser, page, meta, gpu} = await openScene('bench');
  try {
    const frames = Array.from({length: 60}, (_, i) => Math.floor(i * meta.FRAMES / 60));
    const s = await renderFrames(page, frames, join(ROOT, 'frames-benchmark'), 'bench');
    const per = s / 60, full1 = per * meta.FRAMES;
    console.log('\n================ HASIL BENCHMARK CODESPACES ================');
    console.log(`Renderer WebGL   : ${gpu}`);
    console.log(/swiftshader|software|llvmpipe/i.test(gpu)
      ? 'Status GPU       : SOFTWARE — Codespaces tanpa GPU, CPU yang kerja'
      : 'Status GPU       : GPU beneran kepakai');
    console.log(`Benchmark        : 60 frame dalam ${s.toFixed(1)} dtk (startup ${((Date.now() - t0) / 1000 - s).toFixed(1)} dtk di luar)`);
    console.log(`Kecepatan        : ${per.toFixed(3)} detik/frame (${(1 / per).toFixed(2)} frame/detik, 1 proses)`);
    console.log(`Estimasi 852     : 1 proses ${(full1 / 60).toFixed(1)} menit | 4 proses ideal ${(full1 / 4 / 60).toFixed(1)} menit (mesin 4-core)`);
    console.log('Pembanding       : Daytona 0,972 dtk/frame | Colab 1,683 dtk/frame (llvmpipe, CPU 2 thread)');
    console.log('Kirim balik      : screenshot/teks blok HASIL BENCHMARK ini ke Llyod');
    console.log('=======================================================');
  } finally { await browser.close().catch(() => {}); }
}

async function worker() {
  const id = args.worker || process.pid;
  const {browser, page, meta} = await openScene(id);
  try {
    const a = parseInt(args.start || '0', 10);
    const b = Math.min(parseInt(args.end || String(meta.FRAMES), 10), meta.FRAMES);
    const frames = Array.from({length: Math.max(0, b - a)}, (_, i) => a + i);
    const s = await renderFrames(page, frames, resolve(ROOT, args.outdir || 'frames'), id);
    console.log(`[w${id}] SELESAI ${frames.length} frame ${s.toFixed(1)} dtk`);
  } finally { await browser.close().catch(() => {}); }
}

async function full() {
  const t0 = Date.now();
  const workers = Math.max(1, parseInt(args.workers || '4', 10));
  const probe = await openScene('probe');
  const meta = probe.meta; await probe.browser.close();
  const total = meta.FRAMES;
  const framesDir = join(ROOT, 'frames');
  mkdirSync(framesDir, {recursive: true});
  for (const f of readdirSync(framesDir)) if (/^frame-\d+\.jpg$/.test(f)) rmSync(join(framesDir, f));
  const chunk = Math.ceil(total / workers), jobs = [];
  for (let i = 0; i < workers; i++) {
    const a = i * chunk, b = Math.min(total, a + chunk);
    if (a < b) jobs.push(run(process.execPath,
      [join(ROOT, 'render-codespace.mjs'), 'worker', `--start=${a}`, `--end=${b}`,
       '--outdir=frames', `--worker=${i + 1}`]));
  }
  await Promise.all(jobs);
  const have = new Set(readdirSync(framesDir));
  const miss = [];
  for (let f = 0; f < total; f++) if (!have.has(`frame-${String(f).padStart(4, '0')}.jpg`)) miss.push(f);
  if (miss.length) { console.error(`Frame kurang ${miss.length}: ${miss.slice(0, 10)} — encode dibatalkan.`); process.exit(2); }
  const renderS = (Date.now() - t0) / 1000;
  console.log(`Semua ${total} frame jadi ${(renderS / 60).toFixed(1)} menit (${workers} proses). Encode...`);
  mkdirSync(join(ROOT, 'out'), {recursive: true});
  const final = join(ROOT, 'out', 'scene-test-beanhead-codespace.mp4');
  // Codespaces tanpa GPU: encode selalu libx264 CPU.
  const codec = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18'];
  console.log('Encoder:', codec[1]);
  const r = await run('ffmpeg', ['-y', '-hide_banner', '-framerate', String(meta.FPS),
    '-i', join(framesDir, 'frame-%04d.jpg'), '-i', AUDIO,
    '-map', '0:v', '-map', '1:a', ...codec, '-r', String(meta.FPS),
    '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-t', (total / meta.FPS).toFixed(3), '-movflags', '+faststart', final]);
  if (r.code !== 0 || !existsSync(final)) { console.error('Encode GAGAL'); process.exit(3); }
  console.log(`SELESAI total ${((Date.now() - t0) / 60000).toFixed(1)} menit -> ${final} (${(statSync(final).size / 1e6).toFixed(1)} MB)`);
  console.log('Download: klik kanan file di Explorer VS Code > Download.');
}

const fn = {check, benchmark, full, worker}[mode];
if (!fn) { console.error('Mode: check|benchmark|full|worker'); process.exit(2); }
fn().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
