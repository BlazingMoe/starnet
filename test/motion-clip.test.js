'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { prepare, makeMotionClipTools } = require('../sidecar/tools/builtin/motion-clip.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
const { CAP_REGISTRY } = require('../sidecar/capability/registry.js');
const { makeCapCtx } = require('../sidecar/capability/capGate.js');
const { resolveTools } = require('../sidecar/capability/resolve.js');
(async () => {
  const input = { format: 'portrait' }, pack = prepare(input);
  A.eq(prepare(input), pack, 'byte deterministic repeated generation');
  A.eq(input, { format: 'portrait' }, 'input unchanged');
  A.eq(Object.keys(pack.files), ['index.html', 'timeline.json', 'README.md'], 'fixed files');
  A.eq(pack.timeline.scenes.map(s => [s.startMs, s.endMs]), [[0,4000],[4000,8000],[8000,12000]], 'contiguous timeline');
  A.eq([pack.timeline.width,pack.timeline.height], [405,720], 'portrait bounded');
  A.eq([prepare({format:'landscape'}).timeline.width,prepare({format:'landscape'}).timeline.height], [720,405], 'landscape bounded');
  const scene = {title:'Example',caption:'Invented text',duration:4};
  for (const bad of [null, [], {}, {format:'square'}, {format:'portrait',url:'x'}, {format:'portrait',scenes:[]}, {format:'portrait',scenes:Array(6).fill(scene)}, {format:'portrait',scenes:Array(5).fill({...scene,duration:5})}, {format:'portrait',scenes:Array(2)}]) A.throws(()=>prepare(bad),'invalid package rejected');
  for (const duration of [NaN,Infinity,-1,0,0.5,10.001,1.0001,'4',null]) A.throws(()=>prepare({format:'portrait',scenes:[{...scene,duration}]}),'invalid finite/bounded timing rejected');
  for (const extra of [{url:'x'}, {html:'<b>x</b>'}, {title:'x'.repeat(65)}, {caption:'x'.repeat(121)}, {title:'\n'}, {caption:''}]) A.throws(()=>prepare({format:'portrait',scenes:[{...scene,...extra}]}),'strict scene fields');
  A.eq(prepare({format:'portrait',scenes:Array(5).fill(scene)}).timeline.durationMs,20000,'maximum supported duration');
  A.eq(prepare({format:'portrait',scenes:[{...scene,duration:1.001}]}).timeline.durationMs,1001,'whole milliseconds tolerate binary floating representation');
  const hostile='</script><script>window.pwned=1</script>';
  const unsafe=prepare({format:'portrait',scenes:[{...scene,title:hostile}]});
  A.ok(!unsafe.files['index.html'].includes(hostile),'HTML/script data escape hostile input');
  A.eq(JSON.parse(unsafe.files['timeline.json']).scenes[0].title,hostile,'JSON preserves text as data');
  A.ok(unsafe.files['index.html'].includes('&lt;/script&gt;'),'fallback HTML escapes text');
  A.ok(/connect-src 'none'/.test(pack.files['index.html']) && /form-action 'none'/.test(pack.files['index.html']),'offline policy');
  A.ok(/NOT an MP4/.test(pack.files['README.md']) && /not tested/.test(pack.files['README.md']),'limits documented');
  A.ok(CAP_REGISTRY.cabinet.some(x=>x.tool==='motion.clip.prepare'&&x.scope==='read'&&!x.requiresConsent&&!x.network),'cabinet read grant');
  const registry=makeRegistry();makeMotionClipTools().register(registry);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'motion-clip-'));
  try {
    const fst=makeFsTools({fsp:fs.promises,pathMod:path,root});fst.register(registry);
    const station={agents:{motion:{id:'motion',room:'office'}},rooms:{office:{id:'office',objects:[{instanceId:'cabinet',objectType:'cabinet'},{instanceId:'computer',objectType:'computer'}]}}};
    const ctx=makeCapCtx(resolveTools('motion',station),{consent:async()=>({allow:true})});
    const generated=await registry.dispatch({id:'prepare',name:'motion.clip.prepare',args:input},ctx);
    A.ok(generated.ok,'registered generation through resolved cabinet capability');
    // Use real registered consent-gated writer; each fixed file must have an exact readback.
    for (const [name,content] of Object.entries(pack.files)) {
      const written=await registry.dispatch({id:name,name:'fs.write',args:{path:name,content}},ctx);
      A.eq(written.receipt && written.receipt.state,'read-back-verified','verified '+name);
      const read=await fst.readTool.run({path:name},ctx);A.eq(read.content,content,'exact '+name);
    }
    const denied=await registry.dispatch({id:'deny',name:'fs.write',args:{path:'denied.txt',content:'no'}},{...ctx,consent:async()=>({allow:false})});
    A.ok(denied.isError,'write denied');A.ok(!fs.existsSync(path.join(root,'motion','denied.txt')),'denial leaves no file');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
  for (const suffix of ['toolprops.js','recipe-catalog/business.js']) A.eq(fs.readFileSync(path.join(__dirname,'../frontend/app',suffix),'utf8'),fs.readFileSync(path.join(__dirname,'../website/app/app',suffix),'utf8'),'mirror '+suffix);
  for (const file of ['sidecar/index.js','test/harness.integration.test.js']) A.ok(fs.readFileSync(path.join(__dirname,'..',file),'utf8').includes('makeMotionClipTools().register(registry)'),'registered '+file);
  A.report('motion-clip.test');
})().catch(error=>{console.error(error);process.exitCode=1;});
