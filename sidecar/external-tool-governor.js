'use strict';

/* Optional local production tools are separate, on-demand programs. They are discovered only below one
   configured root and may be started only by dedicated host adapters through this governor. No PATH search,
   package install, download, shell or background service lives here. */
const P = require('node:path');
const OS = require('node:os');
const FS = require('node:fs');
const FSP = require('node:fs/promises');
const CP = require('node:child_process');
const MIB = 1024 * 1024, OUTPUT_BYTES = 128 * 1024, COLLECT_BYTES = 2 * MIB;

const PROFILES = Object.freeze({
  siteone: Object.freeze({ label:'SiteOne Crawler', resourceClass:'moderate', phase:'website-audit', candidates:['siteone/siteone.exe','siteone/siteone-crawler.exe'], memory:1024, disk:1024, input:32, timeout:600000, licence:'MIT', adoption:'first-adapter', qualityGate:'bounded crawl coverage and false-positive review against the existing evidence-only audit' }),
  lighthouse: Object.freeze({ label:'Lighthouse', resourceClass:'moderate', phase:'website-audit', candidates:['lighthouse/node.exe','lighthouse/bin/node'], memory:1536, disk:1024, input:1, timeout:480000, licence:'Apache-2.0; separate Node 22+ runtime and Chromium required', adoption:'first-adapter', qualityGate:'repeatable local-fixture scores with browser/version evidence before any wider target support' }),
  rembg: Object.freeze({ label:'rembg', resourceClass:'heavy', phase:'image-finishing', candidates:['rembg/rembg.exe','rembg/.venv/Scripts/rembg.exe'], memory:2048, disk:2048, input:64, timeout:900000, licence:'MIT; model licence separate', adoption:'benchmark-first', qualityGate:'edge, hair, transparency and product-integrity visual benchmark' }),
  blender: Object.freeze({ label:'Blender', resourceClass:'heavy', phase:'3d-production', candidates:['blender/blender.exe'], memory:3072, disk:4096, input:256, timeout:1800000, licence:'GPL-3.0-or-later; separate program only', adoption:'benchmark-first', qualityGate:'render, topology, material, export and human visual acceptance' }),
  kinocut: Object.freeze({ label:'Kinocut', resourceClass:'heavy', phase:'video-production', candidates:['kinocut/kinocut.exe','kinocut/.venv/Scripts/kinocut.exe'], memory:3072, disk:4096, input:512, timeout:1800000, licence:'Apache-2.0; FFmpeg/codecs/assets separate', adoption:'benchmark-first', qualityGate:'full playback, captions, timing, codec, loudness, rights and customer review' }),
  libreoffice: Object.freeze({ label:'LibreOffice', resourceClass:'moderate', phase:'document-rendering', candidates:['libreoffice/program/soffice.exe'], memory:1536, disk:2048, input:128, timeout:600000, licence:'MPL-2.0 / LGPL-3.0-or-later; separate program only', adoption:'fallback-only', qualityGate:'render/readback comparison must beat the existing bounded DOCX/XLSX path' })
});
function whole(v,fallback){const n=Number(v);return Number.isFinite(n)&&n>=0?Math.floor(n):fallback;}
function inside(root,candidate){const rel=P.relative(root,candidate);return rel===''||!!rel&&rel!=='..'&&!rel.startsWith('..'+P.sep)&&!P.isAbsolute(rel);}

function makeExternalToolGovernor(options={}){
  const root=P.resolve(String(options.root||''));
  if(!String(options.root||'').trim()||P.parse(root).root===root) throw Error('external tool root must be a specific directory');
  if(!options.clock||typeof options.clock.now!=='function')throw Error('external tool governor requires an injected clock');
  if(!options.rng||typeof options.rng.bytes!=='function')throw Error('external tool governor requires an injected rng');
  const fs=options.fs||FS,fsp=options.fsp||FSP,os=options.os||OS,spawn=options.spawn||CP.spawn;
  const profiles=options.profiles||PROFILES,now=()=>options.clock.now(),randomBytes=n=>options.rng.bytes(n);
  let active=null;
  function full(rel){if(typeof rel!=='string'||!rel||P.isAbsolute(rel)||rel.includes('\0'))throw Error('invalid external executable candidate');const x=P.resolve(root,rel);if(!inside(root,x))throw Error('external executable escapes configured root');return x;}
  function executable(profile){for(const rel of profile.candidates){const x=full(rel);try{if(fs.statSync(x).isFile())return x;}catch(e){if(e&&(e.code==='ENOENT'||e.code==='ENOTDIR'))continue;throw e;}}return null;}
  function disk(){try{const s=fs.statfsSync(root);return Number(s.bavail)*Number(s.bsize);}catch(_){return null;}}
  function resources(){const d=disk();return{freeMemoryMiB:Math.floor(whole(os.freemem(),0)/MIB),totalMemoryMiB:Math.floor(whole(os.totalmem(),0)/MIB),freeDiskMiB:d==null?null:Math.floor(d/MIB),cpuCount:Math.max(1,Array.isArray(os.cpus())?os.cpus().length:1)};}
  function inspect(){return{mode:'LOW_RESOURCE_OPTIONAL_TOOLS',root,policy:{maxConcurrentExternalJobs:1,persistentBackgroundServices:false,automaticInstallOrDownload:false,pathDiscovery:false,modelDownloadsDuringJob:false,workerThreadHint:2,previewBeforeFinal:true,cachesModelsAndTempUnderRoot:true},active:active?{id:active.id,jobId:active.jobId,startedAt:active.startedAt}:null,resources:resources(),tools:Object.keys(profiles).sort().map(id=>{const p=profiles[id],installed=!!executable(p);return{id,label:p.label,phase:p.phase,resourceClass:p.resourceClass,installed,state:installed?'AVAILABLE_NOT_RUNNING':'NOT_INSTALLED',minFreeMemoryMiB:p.memory,minFreeDiskMiB:p.disk,maxInputMiB:p.input,timeoutMs:p.timeout,licence:p.licence,adoption:p.adoption,qualityGate:p.qualityGate};}),caveat:'Availability and a machine preflight do not prove quality, rights, licence compatibility, privacy, customer acceptance or platform acceptance.'};}
  function preflight(id,request={}){const p=profiles[id];if(!p)throw Error('unknown optional external tool');const r=resources(),gaps=[],input=whole(request.inputBytes,0);if(!executable(p))gaps.push('NOT_INSTALLED');if(active)gaps.push('EXTERNAL_JOB_ACTIVE');if(input>p.input*MIB)gaps.push('INPUT_TOO_LARGE');if(r.freeMemoryMiB<p.memory)gaps.push('LOW_FREE_MEMORY');if(r.freeDiskMiB==null)gaps.push('FREE_DISK_UNKNOWN');else if(r.freeDiskMiB<p.disk)gaps.push('LOW_FREE_DISK');return{id,state:gaps.length?'NOT_READY':'READY_FOR_DEDICATED_ADAPTER',gaps,resources:r,requirements:{minFreeMemoryMiB:p.memory,minFreeDiskMiB:p.disk,maxInputMiB:p.input,timeoutMs:p.timeout},finalExport:request.finalExport===true,caveat:'Resource and installation preflight only; a dedicated adapter must still enforce arguments, network, output, licence and human review gates.'};}
  function environment(id,temp,extra){const state=P.join(root,id,'state'),cache=P.join(root,id,'cache'),env={};for(const k of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','LANG','LC_ALL'])if(process.env[k])env[k]=process.env[k];Object.assign(env,{HOME:state,USERPROFILE:state,APPDATA:P.join(state,'roaming'),LOCALAPPDATA:P.join(state,'local'),XDG_CACHE_HOME:cache,XDG_CONFIG_HOME:P.join(state,'config'),XDG_DATA_HOME:P.join(state,'data'),TEMP:temp,TMP:temp,TMPDIR:temp,HF_HOME:P.join(cache,'huggingface'),TRANSFORMERS_CACHE:P.join(cache,'transformers'),TORCH_HOME:P.join(cache,'torch'),U2NET_HOME:P.join(cache,'u2net'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',OMP_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'2',MKL_NUM_THREADS:'2',RAYON_NUM_THREADS:'2',BLENDER_USER_CONFIG:P.join(state,'blender','config'),BLENDER_USER_SCRIPTS:P.join(state,'blender','scripts'),BLENDER_USER_DATAFILES:P.join(state,'blender','datafiles')});for(const [k,v] of Object.entries(extra||{})){if(!/^[A-Z][A-Z0-9_]{0,63}$/.test(k)||typeof v!=='string'||v.length>4096)throw Error('invalid external environment override');env[k]=v;}return env;}
  function tempFile(temp,rel){if(typeof rel!=='string'||!rel||P.isAbsolute(rel)||rel.includes('\0'))throw Error('invalid external temporary file');const x=P.resolve(temp,rel);if(!inside(temp,x))throw Error('external temporary file escapes job root');return x;}
  function collectPlan(value){
    const items=Array.isArray(value)?value:[];if(items.length>4)throw Error('too many collected external files');
    const names=new Set();
    return items.map(item=>{
      if(!item||typeof item!=='object'||typeof item.name!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(item.name))throw Error('invalid collected external file');
      if(names.has(item.name))throw Error('duplicate collected external file name');names.add(item.name);
      const encoding=item.encoding===undefined?'utf8':item.encoding;if(encoding!=='utf8'&&encoding!=='buffer')throw Error('unsupported collected external file encoding');
      tempFile(root,item.path);
      return{name:item.name,path:item.path,encoding,max:Math.min(COLLECT_BYTES,Math.max(1,whole(item.maxBytes,COLLECT_BYTES)))};
    });
  }
  async function collectFile(temp,item,remaining){
    const target=tempFile(temp,item.path),limit=Math.min(item.max,remaining);
    const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1;
    const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
    const confined=async()=>{if(!inside(await fsp.realpath(temp),await fsp.realpath(target)))throw Error('collected external output escapes job root');};
    await confined();const before=await fsp.lstat(target);
    if(!regular(before))throw Error('collected external output is not a regular single-link file');
    if(before.size>limit)throw Error('collected external output exceeds limit');
    const handle=await fsp.open(target,FS.constants.O_RDONLY|(FS.constants.O_NOFOLLOW||0));
    try{
      const opened=await handle.stat();if(!regular(opened)||!same(before,opened))throw Error('collected external output changed before read');
      // One bounded allocation and a sentinel byte detect growth without an unbounded readFile.
      const data=Buffer.alloc(limit+1);let bytes=0;
      while(bytes<data.length){const read=await handle.read(data,bytes,data.length-bytes,bytes);if(!read.bytesRead)break;bytes+=read.bytesRead;}
      if(bytes>limit)throw Error('collected external output exceeds limit');
      const after=await handle.stat(),pathAfter=await fsp.lstat(target);await confined();
      if(!regular(after)||!regular(pathAfter)||!same(opened,after)||!same(after,pathAfter)||bytes!==after.size)throw Error('collected external output changed during read');
      const output=Buffer.from(data.subarray(0,bytes));
      return item.encoding==='buffer'?{bytes,data:output}:{bytes,text:output.toString('utf8')};
    }finally{await handle.close();}
  }
  async function run(id,spec={}){
    const check=preflight(id,{inputBytes:spec.inputBytes,finalExport:spec.finalExport});if(check.state!=='READY_FOR_DEDICATED_ADAPTER'){const e=Error('external tool preflight failed: '+check.gaps.join(', '));e.code='EXTERNAL_TOOL_NOT_READY';e.preflight=check;throw e;}
    const collect=collectPlan(spec.collectFiles);
    const p=profiles[id],exe=executable(p),cwd=spec.cwd?P.resolve(String(spec.cwd)):P.dirname(exe);if(!inside(root,cwd))throw Error('external cwd escapes configured root');
    const jobId=id+'-'+now()+'-'+randomBytes(6).toString('hex'),temp=P.join(root,'.tmp',jobId);active={id,jobId,startedAt:new Date(now()).toISOString()};let cleanupError=null;const started=now();
    try{await fsp.mkdir(temp,{recursive:true});
      const staged=Array.isArray(spec.stageFiles)?spec.stageFiles:[];if(staged.length>4)throw Error('too many staged external files');let stagedBytes=0;
      for(const item of staged){if(!item||typeof item!=='object')throw Error('invalid staged external file');const data=Buffer.isBuffer(item.data)?item.data:Buffer.from(String(item.data||''),'utf8');stagedBytes+=data.length;if(stagedBytes>64*1024)throw Error('staged external files exceed limit');const target=tempFile(temp,item.path);await fsp.mkdir(P.dirname(target),{recursive:true});await fsp.writeFile(target,data,{flag:'wx'});}
      const madeArgs=typeof spec.argsFactory==='function'?await spec.argsFactory({temp}):spec.args;
      const args=Array.isArray(madeArgs)?madeArgs.slice():[];if(args.length>128||args.some(x=>typeof x!=='string'||x.length>4096||x.includes('\0')))throw Error('invalid bounded external arguments');
      const result=await new Promise((resolve,reject)=>{let out=Buffer.alloc(0),err=Buffer.alloc(0),outTruncated=false,errTruncated=false,timedOut=false,settled=false;const child=spawn(exe,args,{cwd,env:environment(id,temp,spec.env),shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});const add=(a,b,mark)=>{const n=Buffer.concat([a,Buffer.from(b)]);if(n.length>OUTPUT_BYTES){mark();return n.subarray(0,OUTPUT_BYTES);}return n;};if(child.stdout)child.stdout.on('data',x=>{out=add(out,x,()=>{outTruncated=true;});});if(child.stderr)child.stderr.on('data',x=>{err=add(err,x,()=>{errTruncated=true;});});let timer=null;const done=(error,code,signal)=>{if(settled)return;settled=true;if(timer)clearTimeout(timer);if(error)reject(error);else resolve({code,signal,timedOut,out:out.toString('utf8'),err:err.toString('utf8'),outTruncated,errTruncated});};timer=setTimeout(()=>{timedOut=true;try{if(child.kill()===false)done(Error('external tool timeout termination was refused'));}catch(e){done(e);}},Math.min(p.timeout,whole(spec.timeoutMs,p.timeout)));child.once('error',e=>done(e));child.once('close',(c,s)=>done(null,c,s));});
      const files={};let collectedBytes=0;
      for(const item of collect){const file=await collectFile(temp,item,COLLECT_BYTES-collectedBytes);collectedBytes+=file.bytes;if(file.bytes>item.max||collectedBytes>COLLECT_BYTES)throw Error('collected external output exceeds limit');files[item.name]=file;}
      return{id,jobId,state:result.code===0&&!result.timedOut?'PROCESS_COMPLETED_UNREVIEWED':'PROCESS_FAILED',exitCode:result.code,signal:result.signal||null,timedOut:result.timedOut,durationMs:Math.max(0,now()-started),stdout:result.out,stderr:result.err,stdoutTruncated:result.outTruncated,stderrTruncated:result.errTruncated,files,qualityReviewRequired:true};}
    finally{try{await fsp.rm(temp,{recursive:true,force:true});}catch(e){cleanupError=e;}active=null;if(cleanupError){const e=Error('external tool temp cleanup failed');e.code='EXTERNAL_TOOL_CLEANUP_FAILED';e.cause=cleanupError;throw e;}}
  }
  return{root,inspect,preflight,run,profiles};
}
module.exports={makeExternalToolGovernor,PROFILES,constants:{MIB,OUTPUT_BYTES,COLLECT_BYTES}};
