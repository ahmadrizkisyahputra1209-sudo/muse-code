import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'fs';
import {dirname, join} from 'path';
import {fileURLToPath} from 'url';
const root = dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
const out = join(root, 'out'); mkdirSync(out, {recursive: true});
const browser = await puppeteer.launch({executablePath: chrome, headless: 'new',
  args: ['--no-sandbox','--disable-dev-shm-usage','--hide-scrollbars',
         '--force-color-profile=srgb','--use-gl=angle','--use-angle=swiftshader']});
const page = await browser.newPage();
await page.setViewport({width: 1080, height: 1920, deviceScaleFactor: 1});
page.on('pageerror', e => console.error('PAGEERROR', e.message));
page.on('console', m => console.log('CONSOLE', m.type(), m.text()));
await page.goto('file://' + join(root, 'src', 'scene-stills.html'),
  {waitUntil: 'load', timeout: 60000});
await page.waitForFunction(() => window.renderShot, {timeout: 30000});
await page.evaluate(() => document.fonts.ready);
const names = ['still1-dimas-angkot-hook.png','still2-ibu-naik-halte.png','still3-interior-spion-hp.png'];
for (let n = 1; n <= 3; n++) {
  await page.evaluate(k => window.renderShot(k), n);
  await new Promise(r => setTimeout(r, 350));
  await page.screenshot({path: join(out, names[n-1]), type: 'png'});
  console.log('shot', n, names[n-1]);
}
await browser.close();
console.log('DONE');
