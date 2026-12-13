'use strict';
const A=require('./_assert.js');
const fs=require('node:fs'),fsp=require('node:fs/promises'),P=require('node:path'),OS=require('node:os');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {makeExternalToolGovernor}=require('../sidecar/external-tool-governor.js');
const {makeExternalToolTools}=require('../sidecar/tools/builtin/external-tools.js');

(async()=>{
  const root=await fsp.mkdtemp(P.join(OS.tmpdir(),'starnet-external-tools-'));
  await fsp.mkdir(P.join(root,'siteone'),{recursive:true});
  await fsp.writeFile(P.join(root,'siteone','siteone.exe'),'fixture');
  const fakeOs={freemem:()=>4*1024*1024*1024,totalmem:()=>8*1024*1024*1024,cpus:()=>[{},{},{},{}]};
  let launches=0,lastOptions=null,release=null;
  function spawn(exe,args,options){launches++;lastOptions={exe,args,options};const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{child.emit('close',null,'SIGTERM');};release=()=>{child.stdout.end('bounded result');child.stderr.end('review me');child.emit('close',0,null);};return child;}
  const testClock={now:(()=>{let n=1700000000000;return()=>++n;})()};
  const testRng={bytes:()=>Buffer.from('010203040506','hex')};
  const governor=makeExternalToolGovernor({root,os:fakeOs,spawn,clock:testClock,rng:testRng});
  const view=governor.inspect();
  A.eq(view.policy.maxConcurrentExternalJobs,1,'all optional external production is serialized');
  A.eq(view.policy.automaticInstallOrDownload,false,'inspection never installs or downloads');
  A.eq(view.tools.find(x=>x.id==='siteone').state,'AVAILABLE_NOT_RUNNING','exact in-root executable is detected');
  A.eq(view.tools.find(x=>x.id==='blender').state,'NOT_INSTALLED','missing heavyweight program remains optional');
  A.eq(governor.preflight('blender').gaps.includes('NOT_INSTALLED'),true,'missing program cannot pass preflight');
  A.eq(governor.preflight('siteone',{inputBytes:33*1024*1024}).gaps.includes('INPUT_TOO_LARGE'),true,'per-tool input ceiling is enforced before launch');

  process.env.STARNET_TEST_EXTERNAL_SECRET='must-not-leak';
  const running=governor.run('siteone',{args:['--help'],inputBytes:10});
  while(!release) await new Promise(r=>setImmediate(r));
  const busy=governor.preflight('siteone');
  A.eq(busy.gaps.includes('EXTERNAL_JOB_ACTIVE'),true,'a second external job is refused while one owns the slot');
  A.eq(lastOptions.options.shell,false,'external process never receives a shell');
  A.eq(lastOptions.options.env.STARNET_TEST_EXTERNAL_SECRET,undefined,'ambient secrets are not copied to external tools');
  A.eq(lastOptions.options.env.HF_HUB_OFFLINE,'1','model download is disabled during a job');
  A.eq(lastOptions.options.env.OMP_NUM_THREADS,'2','weak-PC worker hint is bounded');
  A.ok(P.relative(root,lastOptions.options.env.HF_HOME).indexOf('..')!==0,'model cache stays under external root');
  release();
  const result=await running;
  A.eq(result.state,'PROCESS_COMPLETED_UNREVIEWED','zero exit remains explicitly unreviewed');
  A.eq(result.qualityReviewRequired,true,'process success never becomes quality acceptance');
  A.eq(result.stdout,'bounded result','bounded stdout is retained');
  A.eq(governor.inspect().active,null,'exclusive slot is released after exit');
  A.eq(fs.existsSync(P.join(root,'.tmp',result.jobId)),false,'per-job temporary files are removed');

  let collectedTemp=null;release=null;
  const collectedRun=governor.run('siteone',{
    stageFiles:[{path:'siteone.conf',data:'# fixed\n'}],
    argsFactory:({temp})=>{collectedTemp=temp;return['--config-file='+P.join(temp,'siteone.conf'),'--output-json-file='+P.join(temp,'report.json')];},
    collectFiles:[{name:'report',path:'report.json',maxBytes:1024}]
  });
  while(!release||!collectedTemp)await new Promise(r=>setImmediate(r));
  A.eq(await fsp.readFile(P.join(collectedTemp,'siteone.conf'),'utf8'),'# fixed\n','dedicated adapter can stage a bounded exact config under job temp');
  await fsp.writeFile(P.join(collectedTemp,'report.json'),'{"ok":true}\n');
  release();
  const collected=await collectedRun;
  A.eq(collected.files.report,{bytes:12,text:'{"ok":true}\n'},'bounded regular output file is collected before cleanup');
  A.eq(collected.stdoutTruncated,false,'stdout truncation is explicit');
  A.eq(fs.existsSync(collectedTemp),false,'collected job temp is removed after read');

  const mkdirFailure=makeExternalToolGovernor({root,os:fakeOs,spawn,fsp:{mkdir:async()=>{throw Error('disk unavailable');},rm:async()=>{}},clock:testClock,rng:testRng});
  let setupFailed=false;try{await mkdirFailure.run('siteone',{args:['--help']});}catch(e){setupFailed=/disk unavailable/.test(String(e&&e.message));}
  A.eq(setupFailed,true,'temporary-directory setup failure is reported');
  A.eq(mkdirFailure.inspect().active,null,'setup failure releases the exclusive slot');

  let registered=null;
  const tools=makeExternalToolTools({governor});tools.register({register(t){registered=t;}});
  const inspected=JSON.parse((await registered.run({})).content);
  A.eq(registered.name,'external.tools.inspect','model receives inspection only');
  A.eq(registered.scope,'read','inspection has no mutation scope');
  A.eq(launches,2,'setup failure and inspection did not launch another process');
  A.eq(inspected.mode,'LOW_RESOURCE_OPTIONAL_TOOLS','inspection explains the active policy');
  A.ok(!('root' in inspected),'model-facing inventory omits host root');
  const {makeRegistry}=require('../sidecar/tools/registry.js');
  const {resolveTools}=require('../sidecar/capability/resolve.js');
  const {makeCapCtx}=require('../sidecar/capability/capGate.js');
  const registry=makeRegistry();
  let inspections=0;
  const modelsRoot=P.join(root,'models');
  await fsp.mkdir(P.join(modelsRoot,'checkpoints'),{recursive:true});
  await fsp.writeFile(P.join(modelsRoot,'checkpoints','private-client.safetensors'),'synthetic');
  await fsp.writeFile(P.join(root,'ComfyUI.exe'),'fixture');
  makeExternalToolTools({governor:{inspect(){inspections++;return governor.inspect();}},
    comfyImages:{desktopRoot:root,modelsRoot}}).register(registry);
  const station={agents:{a:{room:'desk'}},rooms:{desk:{objects:[{objectType:'computer'}]}}};
  const call={id:'inventory',name:'external.tools.inspect',args:{}};
  const resolve=disabledCaps=>resolveTools('a',station,null,{disabledCaps});
  A.ok((await registry.dispatch(call,makeCapCtx(resolve()))).isError,'room without Studio cannot inspect');
  station.rooms.desk.objects.push({objectType:'studio'});
  A.ok((await registry.dispatch(call,makeCapCtx(resolve({studio:true})))).isError,'Studio switch blocks inspection');
  const enabled=resolve();
  A.ok(enabled.deferred.includes(call.name),'inspection discoverable on demand');
  A.ok((await registry.dispatch({...call,args:{modelsRoot:root}},makeCapCtx(enabled))).isError,'agent cannot choose inventory roots');
  A.eq(inspections,0,'denials happen before inspection');
  const inventoryResult=await registry.dispatch(call,makeCapCtx(enabled));
  A.ok(inventoryResult.ok,'Studio grants read-only inspection');
  A.eq(JSON.parse(inventoryResult.content).comfyImages.models.base.checkpoints,1,'configured inventory reaches agent');
  A.ok(!inventoryResult.content.includes('private-client')&&!inventoryResult.content.includes(P.basename(root)),'no local filenames or roots');
  A.eq(inspections,1,'only one authorized inspection');
  for(const file of ['../frontend/app/toolprops.js','../website/app/app/toolprops.js'])
    A.eq(require(file).toolPropType(call.name),'studio','both Studio views map inspection');

  let fixtureLaunches=0,fixtureTemp=null;
  const fixtureSpawn=()=>{fixtureLaunches++;const child=new EventEmitter();queueMicrotask(()=>child.emit('close',0,null));return child;};
  const fixtureGovernor=(io=fsp)=>makeExternalToolGovernor({root,os:fakeOs,spawn:fixtureSpawn,fsp:io,clock:testClock,rng:testRng});
  const binaryGovernor=fixtureGovernor();
  const collectSpec=(collectFiles,write)=>({collectFiles,argsFactory:async({temp})=>{fixtureTemp=temp;await write(temp);return[];}});
  async function rejected(g,spec,pattern,label){let error=null;try{await g.run('siteone',spec);}catch(e){error=e;}A.ok(error&&pattern.test(error.message),label);A.eq(g.inspect().active,null,label+' releases slot');}
  for(const collectFiles of [
    [{name:'out',path:'out',encoding:'base64'}],
    [{name:'out',path:'out'},{name:'out',path:'other'}]
  ])await rejected(binaryGovernor,{collectFiles},/encoding|duplicate/,'invalid collection preflight');
  A.eq(fixtureLaunches,0,'unsupported encoding and duplicate names never spawn');
  const binary=Buffer.from([0xff,0x00,0x80,0x41]);
  const binaryResult=await binaryGovernor.run('siteone',collectSpec([{name:'out',path:'out',encoding:'buffer'}],temp=>fsp.writeFile(P.join(temp,'out'),binary)));
  A.ok(Buffer.isBuffer(binaryResult.files.out.data),'binary output remains a Buffer');
  A.eq(binaryResult.files.out,{bytes:4,data:binary},'binary output preserves invalid UTF-8 and NUL bytes');
  A.eq(fs.existsSync(fixtureTemp),false,'binary collection cleans temp');
  await rejected(binaryGovernor,collectSpec([{name:'out',path:'out',maxBytes:3}],temp=>fsp.writeFile(P.join(temp,'out'),binary)),/exceeds limit/,'oversized output');
  A.eq(fs.existsSync(fixtureTemp),false,'oversized collection cleans temp');
  await rejected(binaryGovernor,collectSpec([{name:'a',path:'a'},{name:'b',path:'b'}],async temp=>{await fsp.writeFile(P.join(temp,'a'),Buffer.alloc(1024*1024+1));await fsp.writeFile(P.join(temp,'b'),Buffer.alloc(1024*1024));}),/exceeds limit/,'aggregate output ceiling');
  A.eq(fs.existsSync(fixtureTemp),false,'aggregate failure cleans temp');
  for(const mode of ['grow','mutate','read-error']){
    let closed=false,maxRead=0;
    const racing=fixtureGovernor({...fsp,open:async(path,flags)=>{
      const handle=await fsp.open(path,flags);let first=true;
      return{stat:()=>handle.stat(),close:async()=>{closed=true;await handle.close();},read:async(buffer,offset,length,position)=>{
        maxRead=Math.max(maxRead,buffer.length);
        if(first){first=false;if(mode==='grow')await fsp.appendFile(path,Buffer.alloc(64));else if(mode==='mutate')await fsp.truncate(path,1);else throw Error('fixture read failure');}
        return handle.read(buffer,offset,length,position);
      }};
    }});
    await rejected(racing,collectSpec([{name:'out',path:'out',encoding:'buffer',maxBytes:8}],temp=>fsp.writeFile(P.join(temp,'out'),binary)),mode==='grow'?/exceeds limit/:mode==='mutate'?/changed during read/:/fixture read failure/,mode+' during collection');
    A.ok(maxRead<=9,'read allocation never exceeds item ceiling plus sentinel');
    A.eq(closed,true,mode+' closes file handle');
    A.eq(fs.existsSync(fixtureTemp),false,mode+' cleans temp');
  }
  const hardLinked=fixtureGovernor();
  await rejected(hardLinked,collectSpec([{name:'out',path:'out'}],async temp=>{await fsp.writeFile(P.join(temp,'original'),binary);await fsp.link(P.join(temp,'original'),P.join(temp,'out'));}),/regular single-link/,'hard-linked output');
  A.eq(fs.existsSync(fixtureTemp),false,'hard-link failure cleans temp');
  const cleanupFailure=fixtureGovernor({...fsp,rm:async()=>{throw Error('fixture cleanup failure');}});
  await rejected(cleanupFailure,collectSpec([{name:'out',path:'missing'}],async()=>{}),/temp cleanup failed/,'cleanup failure after collection error');
  A.eq(fs.existsSync(fixtureTemp),true,'failed cleanup is reported rather than silently claimed');
  await fsp.rm(root,{recursive:true,force:true});
  delete process.env.STARNET_TEST_EXTERNAL_SECRET;
  A.report('external-tool-governor.test');
})().catch(e=>{console.log('FAIL: external-tool-governor — '+(e&&e.stack||e));process.exit(1);});
