import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'fs';
import {dirname, join} from 'path';
import {fileURLToPath} from 'url';
import {execFileSync, spawn} from 'child_process';
const root = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'full';
const workers = parseInt((process.argv.find(a=>a.startsWith('--workers='))||'--workers=4').split('=')[1],10);
const FPS=60;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
async function openPage(){
  const browser = await puppeteer.launch({executablePath:chrome,headless:'new',
    args:['--no-sandbox','--disable-dev-shm-usage','--hide-scrollbars','--force-color-profile=srgb','--use-gl=angle','--use-angle=swiftshader']});
  const page = await browser.newPage();
  await page.setViewport({width:1080,height:1920,deviceScaleFactor:1});
  page.on('pageerror',e=>console.error('PAGEERROR',e.message));
  await page.goto('file://'+join(root,'src','scene-part3-v2.html'),{waitUntil:'load',timeout:60000});
  await page.waitForFunction(()=>window.renderFrame&&window.DUR,{timeout:30000});
  await page.evaluate(()=>document.fonts.ready);
  return {browser,page};
}
async function chunk(a,b,outDir){
  const {browser,page}=await openPage();
  for(let f=a;f<b;f++){
    await page.evaluate(t=>window.renderFrame(t),f/FPS);
    await page.screenshot({path:join(outDir,`frame-${String(f).padStart(5,'0')}.jpg`),type:'jpeg',quality:86});
    if(f%300===0)console.log(`chunk ${a}-${b} at ${f}`);
  }
  await browser.close();
}
async function stills(times,outDir){
  const {browser,page}=await openPage();
  for(const t of times){
    await page.evaluate(tt=>window.renderFrame(tt),t);
    await page.screenshot({path:join(outDir,`still-t${t}.png`),type:'png'});
    console.log('still',t);
  }
  await browser.close();
}
const t0=Date.now();
if(mode==='chunk'){const a=+process.argv[3],b=+process.argv[4];
  const d=join(root,'frames');mkdirSync(d,{recursive:true});await chunk(a,b,d);
  console.log(`CHUNK ${a}-${b} s=${((Date.now()-t0)/1000).toFixed(1)}`);process.exit(0);}
const {browser,page}=await openPage();
const DUR=await page.evaluate(()=>window.DUR);await browser.close();
console.log('DUR',DUR);
mkdirSync(join(root,'out'),{recursive:true});
const sd=join(root,'out','stills');mkdirSync(sd,{recursive:true});
const st=[2,14,19,23,26,29.5,35,38.2,45,50,54,57,61,65,69,72.5,76,79.8].filter(t=>t<DUR-1);
if(mode!=='half2')await stills(st,sd);
if(mode==='preview'){
  const d=join(root,'frames-preview');mkdirSync(d,{recursive:true});
  await chunk(0,FPS*8,d);
  execFileSync('ffmpeg',['-y','-v','error','-framerate',String(FPS),'-i',join(d,'frame-%05d.jpg'),
    '-i',join(root,'audio','mix-final.wav'),'-t','8','-c:v','libx264','-pix_fmt','yuv420p','-crf','18',
    '-preset','medium','-c:a','aac','-b:a','160k',join(root,'out','preview-8s.mp4')]);
}else{
  const FRAMES=Math.round(FPS*DUR), d=join(root,'frames');mkdirSync(d,{recursive:true});
  const HALF=Math.ceil(FRAMES/2);
  const R0=mode==='half2'?HALF:0, R1=mode==='half1'?HALF:FRAMES;
  const cs=Math.ceil((R1-R0)/workers), jobs=[];
  for(let w=0;w<workers;w++){const a=R0+w*cs,b=Math.min(R1,a+cs);if(a>=b)break;
    jobs.push(new Promise((res,rej)=>{const p=spawn(process.execPath,[fileURLToPath(import.meta.url),'chunk',String(a),String(b)],{stdio:'inherit'});
      p.on('exit',c=>c===0?res():rej(new Error('chunk '+c)));}));}
  await Promise.all(jobs);
  if(mode==='half1'||mode==='half2'){
    execFileSync('ffmpeg',['-y','-v','error','-framerate',String(FPS),'-start_number',String(R0),
      '-i',join(d,'frame-%05d.jpg'),'-frames:v',String(R1-R0),'-c:v','libx264','-pix_fmt','yuv420p',
      '-crf','18','-preset','medium','-an',join(root,'out',`part3-v2-${mode}.mp4`)]);
  }else{
    execFileSync('ffmpeg',['-y','-v','error','-framerate',String(FPS),'-i',join(d,'frame-%05d.jpg'),
      '-i',join(root,'audio','mix-final.wav'),'-t',String(DUR),'-c:v','libx264','-pix_fmt','yuv420p','-crf','18',
      '-preset','medium','-c:a','aac','-b:a','160k','-movflags','+faststart',join(root,'out','part3-v2.mp4')]);
  }
}
console.log(`RENDER ${mode} s=${((Date.now()-t0)/1000).toFixed(1)}`);
