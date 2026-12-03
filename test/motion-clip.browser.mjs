/* GitHub fast gate only: deterministic local preview behavior in isolated Chrome. */
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { connectCDP, evalJS, sleep } from '../scripts/lib/cdp.mjs';
const require=createRequire(import.meta.url), A=require('./_assert.js');
const {prepare}=require('../sidecar/tools/builtin/motion-clip.js');
const dir=mkdtempSync(path.join(tmpdir(),'motion-browser-'));
let chrome,cdp;
try {
  if(!process.env.SKYNET_CHROME||!existsSync(process.env.SKYNET_CHROME))throw new Error('SKYNET_CHROME required');
  const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
  const hostile='</script><script>window.pwned=1</script>';
  const pack=prepare({format:'portrait',scenes:[{title:hostile,caption:'Synthetic first scene',duration:2},{title:'Second scene',caption:'Synthetic final scene',duration:3}]});
  for(const [name,content] of Object.entries(pack.files))writeFileSync(path.join(dir,name),content);
  chrome=spawn(process.env.SKYNET_CHROME,['--headless=new','--no-first-run','--no-default-browser-check',`--remote-debugging-port=${port}`,`--user-data-dir=${path.join(dir,'profile')}`,'about:blank'],{stdio:'ignore'});
  cdp=await connectCDP(port);await cdp.send('Page.enable');await cdp.send('Network.enable');
  const external=[];cdp.on('Network.requestWillBeSent',e=>{if(/^https?:/i.test(e.request.url))external.push(e.request.url);});
  await cdp.send('Network.setBlockedURLs',{urls:['http://*','https://*']});
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await cdp.send('Page.navigate',{url:pathToFileURL(path.join(dir,'index.html')).href});
  for(let i=0;i<50;i++){if(await evalJS(cdp,'typeof window.seek === "function"'))break;await sleep(100);}
  A.eq(await evalJS(cdp,'typeof window.seek'),'function','seek exposed');
  A.eq(await evalJS(cdp,'window.pwned === undefined'),true,'hostile script remains data');
  A.eq(await evalJS(cdp,'document.getElementById("title").textContent'),hostile,'hostile text visible safely');
  A.eq(await evalJS(cdp,'window.seek(2)'),{seconds:2,scene:1,progress:0},'boundary chooses next scene');
  A.eq(await evalJS(cdp,'window.seek(99)'),{seconds:5,scene:1,progress:1},'end clamps');
  A.eq(await evalJS(cdp,'window.seek(-1)'),{seconds:0,scene:0,progress:0},'start clamps');
  A.ok(await evalJS(cdp,'(()=>{try{window.seek(NaN);return false}catch{return true}})()'),'nonfinite seek rejected');
  const frame=await evalJS(cdp,'window.seek(1);document.getElementById("stage").outerHTML');
  A.eq(await evalJS(cdp,'window.seek(4);window.seek(1);document.getElementById("stage").outerHTML'),frame,'same frame independent of history');
  await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  A.eq(await evalJS(cdp,'document.activeElement.id'),'play','keyboard reaches play');
  A.eq(await evalJS(cdp,'document.getElementById("play").click();document.getElementById("play").getAttribute("aria-pressed")'),'true','play toggles');
  A.eq(await evalJS(cdp,'document.getElementById("play").click();document.getElementById("play").getAttribute("aria-pressed")'),'false','pause toggles');
  A.eq(await evalJS(cdp,'(()=>{const s=document.getElementById("scrub");s.value="3";s.dispatchEvent(new Event("input"));return document.getElementById("time").textContent})()'),'3.000 s','scrub controls frame');
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  for(let i=0;i<30;i++){if(await evalJS(cdp,'document.getElementById("play").disabled'))break;await sleep(50);}
  A.ok(await evalJS(cdp,'document.getElementById("play").disabled'),'reduced motion disables playback');
  A.eq(await evalJS(cdp,'window.seek(1);getComputedStyle(document.querySelector(".shape")).transform'),'none','reduced motion static shape');
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  for(const format of ['portrait','landscape']){
    writeFileSync(path.join(dir,format+'.html'),prepare({format}).files['index.html']);
    await cdp.send('Page.navigate',{url:pathToFileURL(path.join(dir,format+'.html')).href});
    for(let i=0;i<50;i++){if(await evalJS(cdp,'typeof window.seek === "function" && document.readyState === "complete" && location.pathname.endsWith('+JSON.stringify('/'+format+'.html')+')'))break;await sleep(100);}
    A.ok(await evalJS(cdp,'document.documentElement.scrollWidth <= window.innerWidth'),'small viewport fits '+format);
    A.ok(await evalJS(cdp,'(()=>{const r=document.getElementById("stage").getBoundingClientRect();return r.width<=720&&r.height<=720&&r.left>=0&&r.right<=window.innerWidth})()'),'bounded visible stage '+format);
    A.eq(await evalJS(cdp,'[localStorage.length,sessionStorage.length]'),[0,0],'no browser storage '+format);
  }
  A.eq(external,[],'no external requests');
} finally {
  if(cdp)cdp.ws.close();if(chrome)chrome.kill();
  await sleep(250);rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
A.report('motion-clip.browser');
