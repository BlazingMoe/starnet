/* node test/harness.integration.test.js — THE real-harness contract, end to end and headless.
   Wires the SAME graph the sidecar host builds (registry + web + fs + notebook tools, object=capability
   resolution, the dotted->underscore wire-name boundary, the dispatch guard) and drives a four-step
   mission — web_search -> web_fetch -> fs.write -> final answer — through the UNCHANGED agentic loop on
   the replay provider. Zero network, zero spend (fetch + DNS injected). Proves the agent can actually ACT.

   This is the test that would have caught BOTH default-path showstoppers: the dotted tool names (the wire
   regex assertion) and a CAP_REGISTRY/registration drift (the resolved-toolset assertion). */
'use strict';
const A = require('./_assert.js');
const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('node:zlib');
const events = require('../shared/events.js');
const { makeEmitter } = require('../shared/emitter.js');
const { makeArtifactCollector } = require('../sidecar/artifacts.js');
const { makeReplayProvider } = require('../sidecar/providers/replay.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const { runAgentLoop } = require('../sidecar/loop.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { makeRunJournal, selectSourceReceipts } = require('../sidecar/run-journal.js');
const { makeWebTools } = require('../sidecar/tools/builtin/web.js');
const { makeWebsiteAuditTools } = require('../sidecar/tools/builtin/website-audit.js');
const { makeWebsiteLeadsTools } = require('../sidecar/tools/builtin/website-leads.js');
const { makeEtsyPodTools } = require('../sidecar/tools/builtin/etsy-pod.js');
const { makeFiverrHandoffTools } = require('../sidecar/tools/builtin/fiverr-handoff.js');
const { makeImageOrderTools } = require('../sidecar/tools/builtin/image-order.js');
const { makeServiceStudioTools } = require('../sidecar/tools/builtin/service-studio.js');
const { makeChannelContentTools } = require('../sidecar/tools/builtin/channel-content.js');
const { makeVideoRenderTools } = require('../sidecar/tools/builtin/video-render.js');
const { makeMediaProductionTools } = require('../sidecar/tools/builtin/media-production.js');
const { makeExternalToolTools } = require('../sidecar/tools/builtin/external-tools.js');
const { makeSiteOneAuditTools } = require('../sidecar/tools/builtin/siteone-audit.js');
const { makeLighthouseAuditTools } = require('../sidecar/tools/builtin/lighthouse-audit.js');
const { makeYoutubeUploadTools } = require('../sidecar/tools/builtin/youtube-upload.js');
const { makeWebsiteDemoTools } = require('../sidecar/tools/builtin/website-demo.js');
const { makeMotionClipTools } = require('../sidecar/tools/builtin/motion-clip.js');
const { makeCrmDemoTools } = require('../sidecar/tools/builtin/crm-demo.js');
const { makeConnectorTools } = require('../sidecar/tools/builtin/connectors.js');
const { makeBrowserTools } = require('../sidecar/tools/builtin/browser.js');
const { makeDesktopTools } = require('../sidecar/tools/builtin/desktop.js');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
const { makeDocExtract } = require('../sidecar/tools/builtin/docextract.js');
const { makeNotebookTools } = require('../sidecar/tools/builtin/notebook.js');
const { makeWidgetTools } = require('../sidecar/tools/builtin/widgets.js');
const { makeTodoTool } = require('../sidecar/tools/builtin/todo.js');
const { makeDeliverableTool } = require('../sidecar/tools/builtin/deliverable.js');
const { makeEconomicsTools } = require('../sidecar/tools/builtin/economics.js');
const { calculate: calculateEconomics, reconcile: reconcileEconomics } = require('../sidecar/tools/builtin/economics.js');
const { makeRecallTool } = require('../sidecar/tools/builtin/recall.js');
const { makeToolSearchTool } = require('../sidecar/tools/builtin/toolsearch.js');
const { makeCodeTools } = require('../sidecar/tools/builtin/code.js');
const { makeStationInspectTool } = require('../sidecar/tools/builtin/station-inspect.js');
const { makeTranscriptStore } = require('../sidecar/transcriptstore.js');
const { makeSkillTools } = require('../sidecar/tools/builtin/skills.js');
const { makeSkillStore } = require('../sidecar/skillstore.js');
const { makeQuestTools } = require('../sidecar/tools/builtin/quests.js');
const { makeCommsTools } = require('../sidecar/tools/builtin/comms.js');
const { makeRoutineTools } = require('../sidecar/tools/builtin/routines.js');
const { makeQuestStore } = require('../sidecar/quest-store.js');
const { resolveTools } = require('../sidecar/capability/resolve.js');
const { makeCapCtx } = require('../sidecar/capability/capGate.js');
const { makeConsentBroker } = require('../sidecar/permissions.js');
const { renderRecall, injectRecall, rank, redact } = require('../sidecar/context.js');

const ROOT = path.join(os.tmpdir(), 'starnet-itest-' + process.pid);
const docExtract = makeDocExtract({ inflateRaw:zlib.inflateRawSync });

function zipFixture(files) {
  const locals=[],central=[]; let offset=0;
  for(const [name,text] of Object.entries(files)){
    const nameBuf=Buffer.from(name),data=Buffer.from(text),body=zlib.deflateRawSync(data),lh=Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(8,8);lh.writeUInt32LE(body.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(nameBuf.length,26);locals.push(lh,nameBuf,body);
    const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(8,10);ch.writeUInt32LE(body.length,20);ch.writeUInt32LE(data.length,24);ch.writeUInt16LE(nameBuf.length,28);ch.writeUInt32LE(offset,42);central.push(ch,nameBuf);
    offset+=lh.length+nameBuf.length+body.length;
  }
  const localBuf=Buffer.concat(locals),centralBuf=Buffer.concat(central),eocd=Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(Object.keys(files).length,8);eocd.writeUInt16LE(Object.keys(files).length,10);eocd.writeUInt32LE(centralBuf.length,12);eocd.writeUInt32LE(localBuf.length,16);
  return Buffer.concat([localBuf,centralBuf,eocd]);
}

// canned web: a DDG results page for search, and the ARTICLE ITSELF for fetch. (No real network.)
// The article is served on the DIRECT url, not through r.jina.ai, because that is the path a default
// install actually takes: Jina Reader is keyed now (keyless returns 401), so web_fetch only attempts it
// when a key is configured — which no default station has. This mock used to answer ONLY r.jina.ai, so the
// integration mission was silently exercising a path real users never reach.
const DDG_HTML = '<a class="result__a" href="/l/?uddg=https%3A%2F%2Fexample.com%2Farticle">Example Article</a>' +
  '<div class="result__snippet">A great article about the answer.</div>';
const ARTICLE_HTML = '<html><body><article>The top result confirms the answer is 42.</article></body></html>';
function cannedFetch(url) {
  const u = String(url);
  if (u.indexOf('duckduckgo') >= 0) return Promise.resolve({ status: 200, text: async () => DDG_HTML });
  if (u.indexOf('r.jina.ai') >= 0) return Promise.resolve({ status: 200, text: async () => 'Title: Example\nURL Source: https://example.com/article\nMarkdown Content:\nThe top result confirms the answer is 42.' });
  if (u.indexOf('example.com/article') >= 0) {
    return Promise.resolve({ status: 200, text: async () => ARTICLE_HTML, headers: { get: (h) => (/content-type/i.test(h) ? 'text/html' : '') } });
  }
  return Promise.resolve({ status: 404, text: async () => '', headers: { get: () => '' } });
}

// the model's scripted run: search -> fetch -> write -> report. Tool names are the WIRE names the model
// would actually return (fs_write, not fs.write) — the dispatch boundary maps them back.
const fixture = {
  models: [{ id: 'replay/model', context_length: 8000, pricing: { prompt: '0.000001', completion: '0.000002' }, supportsTools: true }],
  turns: [
    [ { type: 'text', delta: 'On it, Commander — searching.' },
      { type: 'tool_start', index: 0, id: 'c1', name: 'web_search' },
      { type: 'tool_args', index: 0, chunk: '{"query":"the answer"}' },
      { type: 'usage', usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 } },
      { type: 'done', finishReason: 'tool_calls' } ],
    [ { type: 'tool_start', index: 0, id: 'c2', name: 'web_fetch' },
      { type: 'tool_args', index: 0, chunk: '{"url":"https://example.com/article"}' },
      { type: 'usage', usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } },
      { type: 'done', finishReason: 'tool_calls' } ],
    [ { type: 'tool_start', index: 0, id: 'c3', name: 'fs_write' },
      { type: 'tool_args', index: 0, chunk: '{"path":"report.md","content":"# Report\nThe answer is 42."}' },
      { type: 'usage', usage: { prompt_tokens: 80, completion_tokens: 12, total_tokens: 92 } },
      { type: 'done', finishReason: 'tool_calls' } ],
    [ { type: 'text', delta: 'Done, Commander. Saved report.md.' },
      { type: 'usage', usage: { prompt_tokens: 90, completion_tokens: 9, total_tokens: 99 } },
      { type: 'done', finishReason: 'stop' } ]
  ]
};

(async () => {
  const bus = A.makeBus();
  const seq = A.collectBus(bus, events.names());
  const emit = makeEmitter(bus, () => {});

  // ---- build the graph EXACTLY as sidecar/index.js does ----
  let activeDossierJournal = null;
  const registry = makeRegistry();
  makeWebTools({ fetchImpl: cannedFetch, lookup: null, sourceReceiptId: () => '0123456789abcdef0123456789abcdef' }).register(registry);
  makeWebsiteAuditTools().register(registry);
  makeWebsiteLeadsTools().register(registry);
  makeEtsyPodTools().register(registry);
  makeFiverrHandoffTools().register(registry);
  makeImageOrderTools({ fsp, pathMod: path, root: ROOT }).register(registry);
  makeServiceStudioTools().register(registry);
  makeChannelContentTools().register(registry);
  makeVideoRenderTools().register(registry);
  makeMediaProductionTools({ fsp, pathMod: path, root: ROOT }).register(registry);
  makeExternalToolTools({ governor: { inspect: () => ({ mode: 'LOW_RESOURCE_OPTIONAL_TOOLS', tools: [] }) } }).register(registry);
  makeSiteOneAuditTools({ governor: { run: async () => { throw Error('inert harness fixture'); } }, assertSafeUrl: value => new URL(value), assertResolvedSafe: async () => ({ address: '203.0.113.10', family: 4 }), clock: { now: () => 0 } }).register(registry);
  makeLighthouseAuditTools({ governor: { root: path.join(os.tmpdir(), 'inert-external-tools'), run: async () => { throw Error('inert harness fixture'); } }, clock: { now: () => 0 } }).register(registry);
  makeYoutubeUploadTools().register(registry);
  makeCrmDemoTools().register(registry);
  makeWebsiteDemoTools().register(registry);
  makeMotionClipTools().register(registry);
  makeBrowserTools({ driver: { navigate: async u => u, snapshot: async () => [], click: async () => '', type: async () => '', press: async k => k, scroll: async () => '', back: async () => '', getText: async () => '', consoleLog: () => [], handleDialog: async () => ({}), screenshot: async () => '' } }).register(registry);
  makeDesktopTools({ opener: async () => 'launched' }).register(registry);
  makeFsTools({ fsp, pathMod: path, root: ROOT, limits: { writeBytes: 1 << 20, readReturn: 24000 }, redact, docExtract,
    getRunSources: (rid, aid) => {
      if (!activeDossierJournal || rid !== 'dossier-fixture' || aid !== 'agent') throw new Error('source receipts are limited to the dossier run');
      return selectSourceReceipts(activeDossierJournal.inspect(rid), rid, aid);
    }
  }).register(registry);
  makeEconomicsTools().register(registry);
  makeNotebookTools({ store: new Map(), clock: { now: () => 0 } }).register(registry);
  makeWidgetTools({ store: new Map(), clock: { now: () => 0 } }).register(registry);   // WIDGET RAILS Phase 2: widget.set rides the notebook (memory) grant
  makeTodoTool({ store: new Map() }).register(registry);
  makeDeliverableTool({ notes: new Map() }).register(registry);   // deliverable_note rides COMPUTER, so the full office resolves it
  makeToolSearchTool({ registry }).register(registry);   // tool.search — rides the computer object, so it is in every office
  makeCodeTools({}).register(registry);
  makeStationInspectTool({ inspect: () => ({ schemaVersion: 1 }) }).register(registry);
  makeRecallTool({ transcriptStore: makeTranscriptStore({ io: { readAll() { return []; }, append() {} }, clock: { now: () => 0 } }) }).register(registry);
  makeSkillTools({ store: makeSkillStore({ io: { readAll() { return []; }, append() {} }, clock: { now: () => 0 } }) }).register(registry);
  // QUEST V2 §B: quest.update rides the COMPUTER (the 'quest' freebie), present in this office. In-memory questStore
  // so registration + resolve mirror sidecar/index.js exactly (the drift guard below expects quest.update resolved).
  const _qFiles = new Map();
  const _qFs = {
    readFileSync(f) { if (!_qFiles.has(String(f))) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } return _qFiles.get(String(f)); },
    writeFileSync(f, d) { _qFiles.set(String(f), String(d)); }, renameSync(a, b) { _qFiles.set(String(b), _qFiles.get(String(a))); _qFiles.delete(String(a)); },
    existsSync(f) { return _qFiles.has(String(f)); }, mkdirSync() {}, unlinkSync(f) { _qFiles.delete(String(f)); }, openSync() { return 1; }, fsyncSync() {}, closeSync() {}
  };
  makeQuestTools({ store: makeQuestStore({ fs: _qFs, path, workspaces: '/ws', writeDurable: ({ fs }, file, data) => fs.writeFileSync(file, data) }), clock: { now: () => 0 } }).register(registry);
  // COMMS: channel.targets / channel.send ride the placed DISH (capId 'comms'), so this office resolves them —
  // register them here for the same reason every other family is registered: the drift guard below proves the
  // CAP_REGISTRY and the tool registrations agree, and a resolved-but-unregistered tool is exactly the "dark
  // tool" bug it exists to catch. No reachable chats in a headless fixture, which is the honest empty case.
  makeCommsTools({ listTargets: () => [], sendTo: () => Promise.resolve({ ok: false, error: 'no channel in test' }) }).register(registry);
  // connectors.list rides the same placed DISH as web_request (capId 'web'). Registered with NO deps: the
  // honest empty station, which is also the case that must not pretend "you have nothing to add".
  makeConnectorTools({}).register(registry);
  // routine.notepad rides the computer on every runnable station but remains inert without a host-minted
  // scheduled cronJobId. Register the honest unwired shape so the capability/registration drift guard stays exact.
  makeRoutineTools({}).register(registry);

  const station = { agents: { agent: { id: 'agent', room: 'office' } }, rooms: { office: { id: 'office', objects: [
    { instanceId: 'pc1', objectType: 'computer' }, { instanceId: 'd1', objectType: 'dish' },
    { instanceId: 'cab1', objectType: 'cabinet' }, { instanceId: 'nb1', objectType: 'notebook' }
  ] } } };
  const resolved = resolveTools('agent', station);
  // P1.5: drive the mission through the REAL consent broker, not an allow-all stub. The mission's single
  // write (report.md) is sanctioned up-front via a session grant on its danger class (cabinet:write), so it
  // flows through the cache tier — proving a granted mutation is allowed without resorting to Full Access.
  const consent = makeConsentBroker({ sessionKey: 'itest', surface: 'autonomous' });
  consent.grant('session', { name: 'fs.write' }, registry.get('fs.write'));
  consent.grant('session', { name: 'fs.write_csv' }, registry.get('fs.write_csv'));
  consent.grant('session', { name: 'fs.write_xlsx' }, registry.get('fs.write_xlsx'));
  consent.grant('session', { name: 'fs.write_docx' }, registry.get('fs.write_docx'));
  consent.grant('session', { name: 'fs.write_svg_chart' }, registry.get('fs.write_svg_chart'));
  consent.grant('session', { name: 'fs.write_dossier_sources' }, registry.get('fs.write_dossier_sources'));
  const capCtx = makeCapCtx(resolved, { emit, consent, timeoutMs: 5000 });

  // ---- DRIFT GUARDS (these alone would have caught both default-path showstoppers) ----
  const EXPECTED = ['browser.attach', 'browser.back', 'browser.click', 'browser.console', 'browser.detach', 'browser.dialog', 'browser.drag', 'browser.emulate', 'browser.eval', 'browser.find', 'browser.forward', 'browser.get_text', 'browser.hover', 'browser.inspect', 'browser.intercept', 'browser.login', 'browser.navigate', 'browser.network', 'browser.pdf', 'browser.press', 'browser.screenshot', 'browser.scroll', 'browser.select', 'browser.snapshot', 'browser.tab_close', 'browser.tab_select', 'browser.tabs', 'browser.type', 'browser.upload', 'browser.viewport', 'browser.vision', 'browser.wait', 'channel.content.prepare', 'channel.render.finalize', 'channel.render.prepare', 'channel.render.reconcile', 'channel.render.submit', 'channel.send', 'channel.targets', 'code.run', 'connectors.list', 'deliverable_note', 'economics.calculate', 'economics.reconcile', 'etsy.pod.prepare', 'fiverr.handoff.prepare', 'fs.append', 'fs.edit', 'fs.list', 'fs.patch', 'fs.profile_csv', 'fs.read', 'fs.read_csv_rows', 'fs.read_xlsx_range', 'fs.search', 'fs.table_operation', 'fs.write', 'fs.write_csv', 'fs.write_docx', 'fs.write_dossier_sources', 'fs.write_svg_chart', 'fs.write_xlsx', 'fs.xlsx_sheets', 'fs.xlsx_table_operation', 'notebook.feedback', 'notebook.read', 'notebook.write', 'quest.update', 'recall_conversation', 'routine.notepad', 'service.studio.prepare', 'skill.list', 'skill.manage', 'skill.view', 'skill.write', 'station.inspect', 'todo', 'tool.search', 'web_fetch', 'web_request', 'web_search', 'website.audit.pack', 'website.demo.generate', 'website.leads.prepare', 'widget.get', 'widget.set'];
  EXPECTED.push('crm.demo.generate');
  EXPECTED.push('image.order.inspect');
  EXPECTED.push('motion.clip.prepare');
  EXPECTED.push('channel.youtube.prepare', 'channel.youtube.initiate', 'channel.youtube.status', 'channel.youtube.upload', 'channel.youtube.verify');
  EXPECTED.push('website.audit.siteone');
  EXPECTED.push('website.audit.lighthouse_fixture');
  A.eq(resolved.tools.slice().sort(), EXPECTED.slice().sort(), 'office objects resolve to the full toolset (object=capability is real)');
  for (const name of EXPECTED) A.ok(registry.get(name), 'tool registered: ' + name);
  for (const name of ['media.audio.edit', 'media.inspect']) A.ok(registry.get(name), 'studio media tool registered: ' + name);
  A.ok(registry.get('external.tools.inspect'), 'optional external production inspection is registered');

  /* DEFERRAL IS ADVERTISING, NOT CAPABILITY: `resolved.tools` above is the full GRANT set and is what the gate
     reads, so it must still list every deferred tool. Only the wire list narrows. */
  A.ok(resolved.deferred.length > 0, 'this office defers part of its toolset');
  for (const n of resolved.deferred) A.ok(resolved.tools.indexOf(n) >= 0, 'a deferred tool is still granted: ' + n);
  A.ok(resolved.deferred.indexOf('tool.search') < 0, 'tool.search is never itself deferred — the finder cannot be the thing that must be found');
  A.ok(resolved.deferred.indexOf('browser.navigate') < 0, 'the core browsing path stays advertised');
  // Measured with real models (2026-07-26): deferring browser.screenshot made gpt-4.1-mini report a
  // screenshot it never took. A headline capability the model may CLAIM to have performed stays advertised;
  // only the specialist tail is deferred.
  A.ok(resolved.deferred.indexOf('browser.screenshot') < 0, 'a headline capability is never deferred (fabrication risk)');
  A.ok(resolved.deferred.indexOf('browser.vision') < 0, 'nor the other half of "look at the page"');
  A.ok(resolved.deferred.indexOf('browser.network') >= 0, 'the specialist tail IS deferred');
  A.ok(resolved.deferred.indexOf('browser.upload') >= 0, 'and so is the rest of it');

  const deferredNames = new Set(resolved.deferred);
  const coreNames = resolved.tools.filter(n => !deferredNames.has(n));
  const toolDefs = registry.wireFormat(registry.list(new Set(coreNames)));
  const deferredToolDefs = registry.wireFormat(registry.list(deferredNames));
  A.ok(toolDefs.length < resolved.tools.length, 'the advertised list is smaller than the granted list');
  const fromWire = new Map();
  // BOTH lists translate: a revealed tool still has to carry a provider-legal name.
  for (const d of toolDefs.concat(deferredToolDefs)) { const real = d.function.name; const w = real.replace(/\./g, '_'); fromWire.set(w, real); d.function.name = w; }
  for (const d of toolDefs.concat(deferredToolDefs)) A.ok(/^[A-Za-z0-9_-]{1,64}$/.test(d.function.name), 'wire tool name is provider-legal: ' + d.function.name);

  const dispatch = async (c, ctx) => {
    if (fromWire.has(c.name)) c = Object.assign({}, c, { name: fromWire.get(c.name) });
    return registry.dispatch(c, ctx);
  };

  // ---- run the mission ----
  const provider = makeReplayProvider(fixture);
  const cost = makeCostEngine({ priceOf: provider.priceOf });
  const res = await runAgentLoop({
    messages: [{ role: 'user', content: 'find the answer and write report.md' }],
    provider, emit, cost, tools: toolDefs, dispatch, capCtx,
    model: 'replay/model', agentId: 'agent', runId: 'itest',
    limits: { maxIters: 8, maxCostUsd: 1 }, clock: { now: () => 0 }
  });

  // ---- assert the agent actually ACTED ----
  A.eq(res.reason, 'done', 'multi-step mission ends done');
  A.eq(provider.callCount(), 4, 'four model turns (search, fetch, write, report)');

  const calls = seq.filter(e => e.name === 'agent.tool_call').map(e => e.payload.name);
  A.eq(calls, ['web_search', 'web_fetch', 'fs_write'], 'tools called in order (wire names)');

  const tr = seq.filter(e => e.name === 'agent.tool_result').map(e => e.payload);
  A.eq(tr.length, 3, 'exactly one result per call (pairing held)');
  A.ok(tr.every(r => r.isError === false), 'every tool succeeded — no 400, no capdenied, no jail/SSRF block');
  A.ok(seq.find(e => e.name === 'agent.run.error') === undefined, 'no run error across the whole multi-tool run');

  const dl = seq.find(e => e.name === 'deliverable');
  A.ok(dl && dl.payload.kind === 'file' && dl.payload.title === 'report.md', 'fs.write produced a deliverable');

  const onDisk = await fsp.readFile(path.join(ROOT, 'agent', 'report.md'), 'utf8');
  A.ok(/answer is 42/.test(onDisk), 'the report was REALLY written into the agent workspace on disk');

  A.ok(seq.filter(e => e.name === 'agent.token').some(e => /Saved report\.md/.test(e.payload.delta)), 'the final answer streamed to the user');

  // Decision-dossier acceptance fixture: real registry, permissions, loop and disk; scripted model/web.
  // This proves execution plumbing, not research quality or a live provider acceptance.
  {
    const recipe = require('../frontend/app/recipe-catalog/research.js').find(r => r.id === 'decision-dossier');
    const task = require('../frontend/app/recipes.js').fillTask(recipe, { question: 'Compare the fixture options', constraints: 'Use only observed evidence', workspace: 'dossier' });
    A.ok(/save sources\.md first with fs\.write_dossier_sources/i.test(task) && /other three deliverables in this order: comparison\.csv, decision\.md, progress\.md/i.test(task), 'dossier recipe prioritizes the validated source manifest before the other artifacts');
    A.ok(/instead of reopening research merely to make a file look complete/i.test(task), 'remaining gaps are recorded without repeating research for cosmetic completeness');
    const outputs = {
      'comparison.csv': 'option,criterion,evidence,source,uncertainty,fit\nA,answer,42,https://example.com/article,fixture only,meets\nB,answer,unknown,,no evidence,unknown\n',
      'decision.md': '# Decision\nPrefer A in this fixture because the source reports 42. B is unknown.\nConfidence is limited to the fixture. Next reversible step: verify with a real primary source.\n',
      'progress.md': '# Progress\nSource recorded; comparison and decision saved. Real-world verification remains open.\n'
    };
    const turn = (id, name, args) => [
      { type: 'tool_start', index: 0, id, name }, { type: 'tool_args', index: 0, chunk: JSON.stringify(args) }, { type: 'done', finishReason: 'tool_calls' }
    ];
    const receiptId = '0123456789abcdef0123456789abcdef';
    const turns = [turn('ds', 'web_search', { query: 'the answer' }), turn('df', 'web_fetch', { url: 'https://example.com/article' }),
      turn('write-sources', 'fs_write_dossier_sources', { path: 'dossier/sources.md', claims: [{ claim: 'The fetched fixture excerpt reports 42.', receiptId, publicationDate: null, state: 'reference_checked' }] })];
    for (const [name, content] of Object.entries(outputs)) turns.push(turn('write-' + name, 'fs_write', { path: 'dossier/' + name, content }));
    turns.push(turn('read-sources', 'fs_read', { path: 'dossier/sources.md' }));
    for (const name of Object.keys(outputs)) turns.push(turn('read-' + name, 'fs_read', { path: 'dossier/' + name }));
    turns.push([{ type: 'text', delta: 'Fixture dossier saved and read back; live acceptance remains unverified.' }, { type: 'done', finishReason: 'stop' }]);
    const db = A.makeBus(), ds = A.collectBus(db, events.names()), de = makeEmitter(db, () => {});
    const dp = makeReplayProvider({ models: fixture.models, turns });
    const journalDir = path.join(ROOT, 'dossier-journal');
    const journal = makeRunJournal({ dir: journalDir });
    activeDossierJournal = journal;
    journal.begin({ runId: 'dossier-fixture', agentId: 'agent' });
    const dossierDispatch = async (call, ctx) => {
      const name = fromWire.get(call.name) || call.name;
      const tool = registry.get(name);
      journal.toolIntent('dossier-fixture', { callId: call.id, name, argsRaw: JSON.stringify(call.args || {}), mutating: tool.scope === 'write', boundaryModel: 'prepared-dispatch-v1' });
      journal.toolDispatch('dossier-fixture', { callId: call.id, name, mutating: tool.scope === 'write' });
      const result = await dispatch(call, Object.assign({}, ctx, { agentId: 'agent', runId: 'dossier-fixture' }));
      journal.toolResult('dossier-fixture', { callId: call.id, ok: result.ok, isError: result.isError, content: result.content, summary: result.summary, sourceReceipt: result.sourceReceipt || null });
      return result;
    };
    const result = await runAgentLoop({ messages: [{ role: 'user', content: task }], provider: dp, emit: de,
      cost: makeCostEngine({ priceOf: dp.priceOf }), tools: toolDefs, dispatch: dossierDispatch, capCtx,
      model: 'replay/model', agentId: 'agent', runId: 'dossier-fixture',
      onCheckpoint({ phase, messages, turn }) { journal.checkpointMessages('dossier-fixture', { phase, messages, turn }); },
      limits: { maxIters: 15, maxCostUsd: 1 }, clock: { now: () => 0 }
    });
    A.eq(result.reason, 'done', 'decision dossier completes through the shared execution path');
    const results = ds.filter(e => e.name === 'agent.tool_result').map(e => e.payload);
    A.eq(results.length, 10, 'search, fetch, validated manifest, three other writes and four read-backs have paired results');
    A.ok(results.every(r => r.isError === false), 'all dossier tool operations succeed: ' + JSON.stringify(journal.inspect('dossier-fixture').completed.filter(x => x.result.isError).map(x => ({ name:x.intent.name, content:x.result.content }))));
    const sourcesOnDisk = await fsp.readFile(path.join(ROOT, 'agent', 'dossier', 'sources.md'), 'utf8');
    A.ok(sourcesOnDisk.includes(receiptId) && sourcesOnDisk.includes('Structural validation: passed'), 'sources.md is generated and validated from the observed fetch receipt');
    A.ok(sourcesOnDisk.includes('does not validate whether a source supports a claim or whether the claim is true'), 'sources.md disclaims semantic validation');
    for (const [name, content] of Object.entries(outputs)) A.eq(await fsp.readFile(path.join(ROOT, 'agent', 'dossier', name), 'utf8'), content, 'dossier file is really persisted: ' + name);
    const restored = require('../sidecar/run-journal.js').makeRunJournal({ dir: journalDir }).inspect('dossier-fixture');
    A.eq(restored.corrupt, false, 'cold journal inspection reconstructs dossier checkpoints');
    for (const content of [sourcesOnDisk, ...Object.values(outputs)]) A.ok(restored.checkpoint.messages.some(m => m.role === 'tool' && String(m.content).includes(content.trim())), 'read-back evidence survives a fresh journal instance');
    A.eq(restored.completed.find(x => x.intent.name === 'web_fetch').result.sourceReceipt.id, receiptId, 'host receipt survives cold journal reconstruction beside the paired fetch result');
  }

  // CSV data-explanation acceptance fixture: real tool registry/capability/consent, bounded input,
  // paged rows, redaction, two saved artifacts, and independent read-back on the normal agent loop.
  {
    const dataDir = path.join(ROOT, 'agent', 'analysis');
    await fsp.mkdir(dataDir, { recursive: true });
    const csvPath = path.join(ROOT, 'agent', 'sales.csv');
    const csvBytes = Buffer.from('region,amount,note,credential\nNorth,10,first,password=fixture-sensitive-value\nSouth,20,"two\nlines",none\nNorth,30,"=SUM(1,2)",none\n');
    await fsp.writeFile(csvPath, csvBytes);
    const csvStat = await fsp.stat(csvPath);
    const operationCsvPath = path.join(ROOT, 'agent', 'table-sales.csv');
    await fsp.writeFile(operationCsvPath, 'region,amount\nNorth,10\nSouth,20\nNorth,30\n');
    const taskRecipe = require('../frontend/app/recipe-catalog/data.js').find(r => r.id === 'data-explain');
    const task = require('../frontend/app/recipes.js').fillTask(taskRecipe, {
      file: 'sales.csv', question: 'Which region has the most revenue?', workspace: 'analysis'
    });
    const turns = [];
    const tool = (id, name, args) => turns.push([
      { type: 'tool_start', index: 0, id, name },
      { type: 'tool_args', index: 0, chunk: JSON.stringify(args) },
      { type: 'done', finishReason: 'tool_calls' }
    ]);
    tool('profile-csv', 'fs_profile_csv', { path: 'sales.csv', delimiter: ',', hasHeader: true, maxRows: 2 });
    tool('rows-1', 'fs_read_csv_rows', { path: 'sales.csv', delimiter: ',', hasHeader: true, offset: 0, limit: 2 });
    tool('rows-2', 'fs_read_csv_rows', { path: 'sales.csv', delimiter: ',', hasHeader: true, offset: 2, limit: 2 });
    tool('group-sales', 'fs_table_operation', { path:'table-sales.csv', delimiter:',', hasHeader:true, operations:[
      {type:'filter',column:'amount',operator:'gte',value:'0'},
      {type:'group',by:'region',column:'amount',aggregate:'sum'},
      {type:'sort',column:'sum_amount',mode:'numeric',direction:'desc'}
    ] });
    tool('choose-output-folder', 'fs_list', { path: 'analysis' });
    const report = '# Dataset brief\n\nSource: sales.csv; bytes: ' + csvStat.size + '; last modified: ' + csvStat.mtime.toISOString() + '. Profile is PARTIAL: exactly the first 2 data rows were profiled, so these are not whole-file totals. Finite IEEE-754 binary64 values; decimal summaries are approximate and integers outside the safe range may be rounded. The row review covered source rows 1-3 in pages 1-2. Credential-shaped content was scrubbed by StarNet’s configured key-pattern redactor; this is not general PII detection. The quoted multiline field stayed on one logical row and the formula-looking value remained inert. North has $40 and South $20 in this three-row fixture. This describes the fixture data only, not a causal or population claim.\n';
    const findings = 'region,sum_amount\r\nNorth,40\r\nSouth,20\r\n';
    tool('write-report', 'fs_write', { path: 'analysis/dataset-brief-fixture/report.md', content: report });
    tool('write-findings', 'fs_write_csv', { path: 'analysis/dataset-brief-fixture/findings.csv', columns: ['region','sum_amount'], rows: [['North','40'],['South','20']] });
    tool('read-report', 'fs_read', { path: 'analysis/dataset-brief-fixture/report.md' });
    tool('read-findings', 'fs_read', { path: 'analysis/dataset-brief-fixture/findings.csv' });
    turns.push([{ type: 'text', delta: 'Fixture analysis saved and both files read back. The profile covers only rows 1-2; all three data rows were reviewed.' }, { type: 'done', finishReason: 'stop' }]);

    const eb = A.makeBus(), es = A.collectBus(eb, events.names()), ee = makeEmitter(eb, () => {});
    const ep = makeReplayProvider({ models: fixture.models, turns });
    const dispatched = [];
    const dataDispatch = async (call, ctx) => {
      const result = await dispatch(call, ctx);
      dispatched.push({ call, result });
      return result;
    };
    const er = await runAgentLoop({
      messages: [{ role: 'user', content: task }], provider: ep, emit: ee,
      cost: makeCostEngine({ priceOf: ep.priceOf }), tools: toolDefs, dispatch: dataDispatch, capCtx,
      model: 'replay/model', agentId: 'agent', runId: 'csv-explain-fixture',
      limits: { maxIters: 12, maxCostUsd: 1 }, clock: { now: () => 0 }
    });
    A.eq(er.reason, 'done', 'dataset workflow completes through the shared execution path');
    const calls = es.filter(e => e.name === 'agent.tool_call').map(e => e.payload.name);
    A.eq(calls, ['fs_profile_csv','fs_read_csv_rows','fs_read_csv_rows','fs_table_operation','fs_list','fs_write','fs_write_csv','fs_read','fs_read'],
      'workflow profiles, pages rows, checks output folder, saves both files and reads both back');
    const results = dispatched.map(entry => entry.result);
    const csvProfile = JSON.parse(dispatched[0].result.content);
    const tableResult = JSON.parse(dispatched[3].result.content);
    A.eq(JSON.stringify(tableResult.rows),JSON.stringify([['North','40'],['South','20']]),'recipe dispatcher dispatches an actual filter-group-sort pipeline');
    A.eq(tableResult.steps,[{type:'filter',inputRows:3,outputRows:3},{type:'group',inputRows:3,outputRows:2},{type:'sort',inputRows:2,outputRows:2}],'dispatcher returns exact row counts for all pipeline steps');
    A.eq(tableResult.resultScope,'whole_source','nonreducing filter preserves whole-source group scope');
    A.eq(csvProfile.source.bytes, csvStat.size, 'report fixture captures the exact source byte count');
    A.eq(csvProfile.source.lastModified, csvStat.mtime.toISOString(), 'report fixture captures the source timestamp returned by the tool');
    A.ok(report.includes(csvProfile.numericSemantics), 'saved report preserves the exact numeric approximation caveat from the profiler');
    A.ok(report.includes('Source: ' + csvProfile.source.path + '; bytes: ' + csvProfile.source.bytes + '; last modified: ' + csvProfile.source.lastModified), 'saved report metadata matches the actual tool provenance');
    A.eq(results.length, calls.length, 'each dataset workflow action has a paired result');
    A.ok(results.every(r => r.isError === false), 'all dataset workflow tool calls succeed');
    A.ok(results.some(r => /"status":"partial"/.test(r.content || '')), 'fixture exercises and exposes an actual partial CSV profile');
    A.ok(!results.some(r => /fixture-sensitive-value/.test(r.content || '')), 'CSV row output scrubs key-shaped secrets with the shared production redactor');
    A.ok(results.some(r => (r.content || '').includes('[redacted-secret]')), 'row pages contain the configured redaction result');
    const firstCsvPage = JSON.parse(dispatched[1].result.content);
    const secondCsvPage = JSON.parse(dispatched[2].result.content);
    A.eq(firstCsvPage.rows[1][2], 'two\nlines', 'quoted newline stays inside one logical CSV cell');
    A.eq(secondCsvPage.rows[0][2], '=SUM(1,2)', 'formula-like input remains an inert string');
    A.eq(await fsp.readFile(csvPath), csvBytes, 'source dataset remains byte-for-byte unchanged');
    A.eq(await fsp.readFile(operationCsvPath, 'utf8'), 'region,amount\nNorth,10\nSouth,20\nNorth,30\n', 'table operation source remains unchanged');
    A.eq(await fsp.readFile(path.join(dataDir, 'dataset-brief-fixture', 'report.md'), 'utf8'), report, 'report artifact is persisted exactly');
    A.eq(await fsp.readFile(path.join(dataDir, 'dataset-brief-fixture', 'findings.csv'), 'utf8'), findings, 'structured findings artifact is persisted exactly');
    A.ok(results.some(r => (r.content || '').includes('PARTIAL: exactly the first 2 data rows')), 'read-back tool returns the explicit partial coverage caveat');
    A.ok(results.some(r => (r.content || '').includes('region,sum_amount\r\nNorth,40\r\nSouth,20')), 'CSV writer and read-back return the operation computed headers and grouped rows');
  }

  // XLSX Explain This Data: actual cabinet capability, redacted metadata/cells, bounded pages, consented
  // saved outputs/read-back, an unchanged source, jailed path denial, and no read-side freshness refresh.
  {
    const bytes=zipFixture({
      'xl/workbook.xml':'<workbook><sheets><sheet name="sk-or-v1-abcdef0123456789abcdef0123456789" sheetId="sk-or-v1-abcdef0123456789abcdef0123456789" state="hidden" r:id="r1"/><sheet name="Other" sheetId="2" state="visible" r:id="r2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml':'<sst><si><t>Region</t></si><si><t>Amount</t></si><si><t>North</t></si><si><t>South</t></si></sst>',
      'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>credential</t></is></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>10</v></c><c r="C2" t="inlineStr"><is><t>sk-or-v1-abcdef0123456789abcdef0123456789</t></is></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><f>10+10</f><v>20</v></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row r="1"><c r="A1"><v>99</v></c></row></sheetData></worksheet>'
    });
    const source=path.join(ROOT,'agent','survey.xlsx'); await fsp.writeFile(source,bytes); const stat=await fsp.stat(source);
    const recipe=require('../frontend/app/recipe-catalog/data.js').find(r=>r.id==='data-explain');
    const explicitRequest='Which region has the higher amount? Save findings as an Excel/XLSX workbook.';
    const task=require('../frontend/app/recipes.js').fillTask(recipe,{file:'survey.xlsx',question:explicitRequest,workspace:'analysis'});
    const turns=[],tool=(id,name,args)=>turns.push([{type:'tool_start',index:0,id,name},{type:'tool_args',index:0,chunk:JSON.stringify(args)},{type:'done',finishReason:'tool_calls'}]);
    tool('xlsx-sheets','fs_xlsx_sheets',{path:'survey.xlsx'});
    tool('xlsx-page-1','fs_read_xlsx_range',{path:'survey.xlsx',sheetIndex:0,startRow:1,rowCount:2,startCol:1,colCount:3});
    tool('xlsx-page-2','fs_read_xlsx_range',{path:'survey.xlsx',sheetIndex:0,startRow:3,rowCount:2,startCol:1,colCount:3});
    tool('xlsx-output-folder','fs_list',{path:'analysis'});
    const report='# Workbook findings\n\nSource: survey.xlsx; bytes: '+stat.size+'; modified: '+stat.mtime.toISOString()+'. Selected sheetIndex 0; its returned name was redacted. Rows 1-3 show North 10 and South 20 from stored cells. The formula cache for South is present but unverified and may be stale. A credential-shaped cell was redacted; no sensitive-data scan was performed. This fixture does not establish causation.\n';
    const findingColumns=['finding','evidence_range','observed_evidence','interpretation','confidence'];
    const findingRows=[['Higher amount','rows 1-3','North 10; South cached 20','South is higher in the observed fixture','medium because its cache is unverified']];
    tool('xlsx-report','fs_write',{path:'analysis/xlsx-fixture/report.md',content:report});
    tool('xlsx-read-report','fs_read',{path:'analysis/xlsx-fixture/report.md'});
    tool('xlsx-findings','fs_write_xlsx',{path:'analysis/xlsx-fixture/findings.xlsx',sheetName:'Findings',columns:findingColumns,rows:findingRows});
    tool('xlsx-findings-sheets','fs_xlsx_sheets',{path:'analysis/xlsx-fixture/findings.xlsx'});
    tool('xlsx-read-findings','fs_read_xlsx_range',{path:'analysis/xlsx-fixture/findings.xlsx',sheetIndex:0,startRow:1,rowCount:2,startCol:1,colCount:5});
    turns.push([{type:'text',delta:'Workbook pages reviewed; report and requested XLSX findings workbook saved and read back.'},{type:'done',finishReason:'stop'}]);
    const eb=A.makeBus(),es=A.collectBus(eb,events.names()),ee=makeEmitter(eb,()=>{}),ep=makeReplayProvider({models:fixture.models,turns}),results=[];
    const er=await runAgentLoop({messages:[{role:'user',content:task}],provider:ep,emit:ee,cost:makeCostEngine({priceOf:ep.priceOf}),tools:toolDefs,dispatch:async(c,ctx)=>{const r=await dispatch(c,ctx);results.push({call:c,result:r});return r;},capCtx,model:'replay/model',agentId:'agent',runId:'xlsx-explain-fixture',limits:{maxIters:12,maxCostUsd:1},clock:{now:()=>0}});
    A.eq(er.reason,'done','XLSX data workflow completes through the shared agent loop');
    A.eq(es.filter(e=>e.name==='agent.tool_call').map(e=>e.payload.name),['fs_xlsx_sheets','fs_read_xlsx_range','fs_read_xlsx_range','fs_list','fs_write','fs_read','fs_write_xlsx','fs_xlsx_sheets','fs_read_xlsx_range'], 'explicit XLSX request discovers source sheets, saves report, writes workbook, and reads both artifacts back');
    A.ok(results.every(x=>!x.result.isError),'all XLSX recipe tools complete successfully');
    const sheetListing=JSON.parse(results[0].result.content),page1=JSON.parse(results[1].result.content),page2=JSON.parse(results[2].result.content);
    A.eq(sheetListing.sheets[0].name,'[redacted-key]','production redactor is applied to workbook sheet names');
    A.eq(sheetListing.sheets[0].state,'hidden','hidden sheet state remains visible when not sensitive');
    A.ok(!JSON.stringify(sheetListing).includes('sk-or-v1-abcdef0123456789abcdef0123456789'),'workbook listing does not leak raw name or sheetId');
    A.eq(page1.rows[1].cells[2].value,'[redacted-key]','production redactor is applied to XLSX cell content');
    A.eq(page2.rows[0].cells[1].formulaCache,'present_unverified','formula cache confidence is explicit in real tool output');
    A.ok(!results.some(x=>String(x.result.content).includes('sk-or-v1-abcdef0123456789abcdef0123456789')),'credential-shaped XLSX value never appears in tool output');
    A.eq(await fsp.readFile(source),bytes,'XLSX recipe leaves original source bytes unchanged');
    A.eq(await fsp.readFile(path.join(ROOT,'agent','analysis','xlsx-fixture','report.md'),'utf8'),report,'XLSX recipe report is saved exactly');
    A.eq(results[6].result.receipt.state,'read-back-verified','requested XLSX findings write has exact byte read-back verification');
    A.eq(results[6].result.receipt.path,'analysis/xlsx-fixture/findings.xlsx','verified workbook receipt identifies the requested artifact');
    A.eq(JSON.parse(results[7].result.content).sheets[0].name,'Findings','written workbook sheet discovery returns the explicit safe worksheet name');
    const findingsReadback=JSON.parse(results[8].result.content);
    A.eq(findingsReadback.rows[0].cells.map(c=>c.value),findingColumns,'read-back workbook contains the expected headers');
    A.eq(findingsReadback.rows[1].cells.map(c=>c.value),findingRows[0],'read-back workbook contains the expected finding');
    A.ok((await fsp.stat(path.join(ROOT,'agent','analysis','xlsx-fixture','findings.xlsx'))).size===results[6].result.receipt.verifiedBytes,'requested XLSX deliverable exists at its verified size');
    const denied=await dispatch({name:'fs.xlsx_sheets',args:{path:'../outside.xlsx'}},capCtx);
    A.eq(denied.isError,true,'XLSX path traversal outside the agent jail is denied');
    const freshness=path.join(ROOT,'agent','freshness.xlsx'); await fsp.writeFile(freshness,bytes);
    const seen=await dispatch({name:'fs.xlsx_sheets',args:{path:'freshness.xlsx'}},capCtx); A.eq(seen.isError,false,'XLSX metadata read succeeds');
    await fsp.writeFile(freshness,'external replacement');
    const overwrite=await dispatch({name:'fs.write',args:{path:'freshness.xlsx',content:'authorized fixture replacement'}},capCtx);
    A.eq(overwrite.isError,false,'read-only XLSX access does not refresh overwrite freshness stamps');
  }

  // Explicit Word request: replay the recipe through real registry/capability/consent dispatch,
  // including source read/profile, DOCX write and text read-back; default markdown is not also written.
  {
    const csv=Buffer.from('region,amount\nNorth,10\nSouth,20\n','utf8'), source=path.join(ROOT,'agent','survey-docx.csv');
    await fsp.writeFile(source,csv);
    const recipe=require('../frontend/app/recipe-catalog/data.js').find(r=>r.id==='data-explain');
    const request='Which region has the higher amount? Save the report as a Word DOCX document.';
    const task=require('../frontend/app/recipes.js').fillTask(recipe,{file:'survey-docx.csv',question:request,workspace:'analysis'});
    const turns=[],tool=(id,name,args)=>turns.push([{type:'tool_start',index:0,id,name},{type:'tool_args',index:0,chunk:JSON.stringify(args)},{type:'done',finishReason:'tool_calls'}]);
    tool('docx-profile','fs_profile_csv',{path:'survey-docx.csv',delimiter:',',hasHeader:true});
    tool('docx-rows','fs_read_csv_rows',{path:'survey-docx.csv',delimiter:',',hasHeader:true,offset:0,limit:20});
    tool('docx-output-folder','fs_list',{path:'analysis'});
    const blocks=[{type:'heading',text:'Finding'},{type:'paragraph',text:'South has the higher observed amount.'},{type:'table',columns:['Region','Observed amount'],rows:[['North','10'],['South','20']]},{type:'paragraph',text:'The source contains two data rows.'}];
    tool('docx-report','fs_write_docx',{path:'analysis/docx-fixture/report.docx',title:'Regional amount findings',blocks});
    tool('docx-read-report','fs_read',{path:'analysis/docx-fixture/report.docx'});
    turns.push([{type:'text',delta:'The requested Word report was saved and its extracted text verified.'},{type:'done',finishReason:'stop'}]);
    const eb=A.makeBus(),es=A.collectBus(eb,events.names()),ee=makeEmitter(eb,()=>{}),ep=makeReplayProvider({models:fixture.models,turns}),results=[];
    const er=await runAgentLoop({messages:[{role:'user',content:task}],provider:ep,emit:ee,cost:makeCostEngine({priceOf:ep.priceOf}),tools:toolDefs,dispatch:async(c,ctx)=>{const r=await dispatch(c,ctx);results.push({call:c,result:r});return r;},capCtx,model:'replay/model',agentId:'agent',runId:'docx-explain-fixture',limits:{maxIters:8,maxCostUsd:1},clock:{now:()=>0}});
    A.eq(er.reason,'done','explicit DOCX data workflow completes through the shared agent loop');
    A.eq(es.filter(e=>e.name==='agent.tool_call').map(e=>e.payload.name),['fs_profile_csv','fs_read_csv_rows','fs_list','fs_write_docx','fs_read'],'DOCX recipe profiles source, writes exactly the requested report format, and reads it back');
    A.ok(results.every(x=>!x.result.isError),'all explicit DOCX recipe tool calls succeed');
    A.eq(await fsp.readFile(source),csv,'DOCX recipe leaves source bytes unchanged');
    A.ok(!fs.existsSync(path.join(ROOT,'agent','analysis','docx-fixture','report.md')),'explicit DOCX request does not also create the default markdown report');
    A.eq(results[3].result.receipt.state,'read-back-verified','DOCX recipe write carries an exact verified receipt');
    A.ok(results[4].result.content.includes('South has the higher observed amount')&&results[4].result.content.includes('Observed amount')&&results[4].result.content.includes('North')&&results[4].result.content.includes('20'),'recipe fs.read returns DOCX paragraph and table text after write');
  }

  // ---- P1.5 default-deny: an UN-granted mutation under an autonomous surface is denied, body never runs ----
  // (a fresh broker with no grant — the same fs.write the model is fully capable of calling otherwise.)
  const denyCtx = makeCapCtx(resolved, { emit, consent: makeConsentBroker({ sessionKey: 'deny', surface: 'autonomous' }), timeoutMs: 5000 });
  const denied = await dispatch({ name: 'fs_write', args: { path: 'unsanctioned.md', content: 'nope' } }, denyCtx);
  A.eq(denied.isError, true, 'un-granted mutation default-denies');
  const deniedCsv = await dispatch({ name: 'fs_write_csv', args: { path: 'unsanctioned.csv', columns: ['x'], rows: [['=1+1']] } }, denyCtx);
  A.eq(deniedCsv.isError, true, 'un-granted structured CSV mutation default-denies');
  const deniedXlsx = await dispatch({ name: 'fs_write_xlsx', args: { path: 'unsanctioned.xlsx', columns: ['x'], rows: [['value']] } }, denyCtx);
  A.eq(deniedXlsx.isError, true, 'un-granted structured XLSX mutation default-denies');
  const deniedDocx = await dispatch({ name: 'fs_write_docx', args: { path: 'unsanctioned.docx', title:'Denied', blocks:[{type:'paragraph',text:'never write'}] } }, denyCtx);
  A.eq(deniedDocx.isError, true, 'un-granted structured DOCX mutation default-denies');
  const deniedChart = await dispatch({ name: 'fs_write_svg_chart', args: { path:'unsanctioned.svg', title:'Denied', categories:['A'], series:[{name:'Value',values:[1]}] } }, denyCtx);
  A.eq(deniedChart.isError, true, 'un-granted SVG chart mutation default-denies');
  let csvWrote = true; try { await fsp.access(path.join(ROOT, 'agent', 'unsanctioned.csv')); } catch (e) { csvWrote = false; }
  A.ok(!csvWrote, 'the denied CSV mutation never touched disk');
  let xlsxWrote = true; try { await fsp.access(path.join(ROOT, 'agent', 'unsanctioned.xlsx')); } catch (e) { xlsxWrote = false; }
  A.ok(!xlsxWrote, 'the denied XLSX mutation never touched disk');
  let docxWrote = true; try { await fsp.access(path.join(ROOT, 'agent', 'unsanctioned.docx')); } catch (e) { docxWrote = false; }
  A.ok(!docxWrote, 'the denied DOCX mutation never touched disk');
  let chartWrote = true; try { await fsp.access(path.join(ROOT, 'agent', 'unsanctioned.svg')); } catch (e) { chartWrote = false; }
  A.ok(!chartWrote, 'the denied SVG chart mutation never touched disk');
  const grantedXlsx = await dispatch({ name: 'fs_write_xlsx', args: { path: 'analysis/approved.xlsx', columns: ['x'], rows: [['consented']] } }, capCtx);
  A.eq(grantedXlsx.isError, false, 'session-granted XLSX mutation succeeds through the real capability/consent boundary');
  A.eq(grantedXlsx.receipt.state, 'read-back-verified', 'granted XLSX write retains the verified mutation receipt');
  A.ok((await fsp.stat(path.join(ROOT, 'agent', 'analysis', 'approved.xlsx'))).size === grantedXlsx.receipt.verifiedBytes,
    'granted XLSX lands inside the agent workspace with the receipted byte count');
  const grantedChart = await dispatch({ name:'fs_write_svg_chart', args:{path:'analysis/approved.svg',title:'Approved chart',categories:['A','B'],series:[{name:'Value',values:[1,2]}]} }, capCtx);
  A.eq(grantedChart.isError, false, 'session-granted SVG chart succeeds through the real capability/consent boundary');
  A.eq(grantedChart.receipt.state, 'read-back-verified', 'granted SVG chart retains the verified mutation receipt');
  A.ok((await fsp.readFile(path.join(ROOT,'agent','analysis','approved.svg'),'utf8')).includes('data-axis="zero"'),'granted chart bytes contain the mandatory zero baseline');
  A.eq(denied.summary, 'denied', 'denial surfaced as a consent denial, not a crash');
  A.ok(/silence is not consent/.test(denied.content), 'denial carries the silence-is-not-consent reason');
  let wrote = true; try { await fsp.access(path.join(ROOT, 'agent', 'unsanctioned.md')); } catch (e) { wrote = false; }
  A.ok(!wrote, 'the denied write never touched disk (no action on deny)');

  // ---- Cortex (M-mem.3): the recalled-memory injection the host performs before a run. Mirrors index.js's
  //      composition exactly — RANK the notebook by relevance to THIS message (BM25 + recency/trust/pin),
  //      surface the top few as a fence before the user message, and emit memory.used per surfaced record.
  //      An empty notebook is byte-identical (the memoryless run is unchanged). ----
  {
    const notes = [{ id: 'note_1', title: 'API base', body: 'openrouter.ai/api/v1', ts: 1 },
                   { id: 'note_2', title: 'User tz', body: 'PST timezone', ts: 2 }];
    const convo = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'what is the api base url again?' }];
    const ranked = rank(notes, 'what is the api base url again?', { now: 100 });
    A.eq(ranked[0].id, 'note_1', 'M-mem.3: the query-relevant note ranks first');
    A.eq(ranked.length, 1, 'relevance floor: the zero-overlap note is DROPPED under a real query (no off-topic padding)');
    const r = renderRecall(ranked, { limit: 1500 });
    A.eq(r.count, 1, 'only the relevant note is recalled');
    A.ok(r.text.indexOf('API base') >= 0 && r.text.indexOf('User tz') === -1, "recall surfaces the relevant note and withholds the off-topic one");
    const withMem = injectRecall(convo, r.text);
    A.eq(withMem.length, 3, 'recall adds exactly one system note');
    A.eq(withMem[2], convo[1], 'fence sits immediately before the newest user message');
    A.ok(withMem[1].role === 'system' && /recalled-memory/.test(withMem[1].content), 'fence is a system note');
    // index.js emits memory.used for the ids renderRecall actually SURFACED (excludes blocked/skipped) — mirror it
    A.eq(JSON.stringify(r.usedIds), JSON.stringify(['note_1']),
      'memory.used fires for each surfaced record (driven by renderRecall.usedIds, not positional ranked[i])');
    const empty = injectRecall(convo, renderRecall(rank([], 'q', { now: 0 }), {}).text);
    A.eq(JSON.stringify(empty), JSON.stringify(convo), 'empty notebook -> byte-identical messages (memoryless run unchanged)');
  }

  // ---- Lane 5 (truthful telemetry): a PROVIDER-TRUNCATED reply must surface finishReason on BOTH the return
  //      value (index.js gates reflection/study/skills on it) AND the emitted agent.run.end event (the frontend
  //      renders a "cut short" recap instead of a delivered crate). A clean 'stop' still omits it. ----
  {
    const cutBus = A.makeBus();
    const cutSeq = A.collectBus(cutBus, events.names());
    const cutEmit = makeEmitter(cutBus, () => {});
    // Explicit opt-out preserves the cut-short telemetry contract for a host that disables semantic continuation.
    const cutProvider = makeReplayProvider({
      models: fixture.models,
      turns: [[ { type: 'text', delta: 'The answer begins but is cut o' },
                { type: 'usage', usage: { prompt_tokens: 30, completion_tokens: 7, total_tokens: 37 } },
                { type: 'done', finishReason: 'length' } ]]
    });
    const cutCost = makeCostEngine({ priceOf: cutProvider.priceOf });
    const cutRes = await runAgentLoop({
      messages: [{ role: 'user', content: 'write me a long essay' }],
      provider: cutProvider, emit: cutEmit, cost: cutCost, tools: toolDefs, dispatch, capCtx,
      model: 'replay/model', agentId: 'agent', runId: 'cut1',
      limits: { maxIters: 8, maxCostUsd: 1, outputContinuation: false }, clock: { now: () => 0 }
    });
    A.eq(cutRes.reason, 'done', 'a truncated turn with prose still ends reason:done (not a new run-end reason)');
    A.eq(cutRes.finishReason, 'length', 'finishReason:length rides the RETURN value (index.js reflection gate)');
    const cutEnd = cutSeq.find(e => e.name === 'agent.run.end' && e.payload.runId === 'cut1');
    A.ok(cutEnd, 'agent.run.end emitted for the truncated run');
    A.eq(cutEnd.payload.finishReason, 'length', 'finishReason:length rides the EMITTED event too (the frontend reads it)');
    A.ok(events.validate('agent.run.end', cutEnd.payload).ok, 'the finishReason-carrying run-end payload is still schema-valid');
    // a CLEAN stop omits finishReason entirely (old clean-run payloads stay byte-identical).
    const cleanEnd = seq.find(e => e.name === 'agent.run.end' && e.payload.runId === 'itest');
    A.ok(cleanEnd && cleanEnd.payload.finishReason === undefined, 'a clean run omits finishReason (additive, not always-on)');
  }

  // Offer and Economics dossier synthetic acceptance: exact calculator dispatch followed by the existing
  // consented verified writers, read-back and collector. No live inputs or external action are used.
  {
    const recipe = require('../frontend/app/recipe-catalog/business.js').find(r => r.id === 'offer-economics-dossier');
    A.ok(recipe, 'offer economics dossier is in the existing business catalogue');
    const task = require('../frontend/app/recipes.js').fillTask(recipe, {
      offer: 'Synthetic bicycle repair studios: one-page fictional website concept',
      scope: 'one draft page; excludes domain, hosting, outreach and booking; one revision; synthetic assets only',
      assumptions: 'EUR; synthetic operator estimate dated 2026-10-26; gross revenue EUR 250.00; platform fee EUR 10.00; materials EUR 55.00; refunds EUR 0.00; total time 180 minutes; separately supplied opening cash EUR 150.00, reserve EUR 50.00 and dated outflow/inflow assumptions through 2026-10-28',
      workspace: 'offer-fixture'
    });
    A.ok(/NEVER do arithmetic in prose/.test(task) && /call economics\.calculate/.test(task), 'recipe directs supported arithmetic to the deterministic planning tool');
    A.ok(/call economics\.reconcile separately/.test(task) && /Never edit, replace, rename or write into source files/.test(task), 'recipe keeps supplied actual imports separate and immutable');
    const inputPath = path.join(ROOT, 'agent', 'offer-source.txt');
    const inputBytes = Buffer.from('Synthetic operator brief; immutable fixture input.');
    await fsp.writeFile(inputPath, inputBytes);
    const outputs = {
      'offer.md': '# Offer\nSynthetic fictional bicycle repair website concept. One draft page, one revision; excludes domain, hosting, outreach and booking. Synthetic assets only.\n',
      'rights-and-policy.md': '# Rights and policy\nFictional business and synthetic concept only; no real site was inspected. Use original or licensed assets only. Customer permissions, hosting/legal checks and future maintenance terms remain unknown. No account, outreach, domain, booking or publication.\n',
      'pilot-plan.md': '# Pilot\nPrepare one private fictional bicycle repair website concept using synthetic assets. Maximum spend: EUR 0 by operator instruction. Track production, sales, support and revisions separately; time remains unknown until logged. Stop if rights, scope or hosting costs are unclear. No domain purchase, message, booking or publication.\n'
    };
    const econScenario = {
      scenarioId: 'synthetic-pilot', currency: 'EUR', asOf: '2026-10-26', status: 'estimate', source: 'synthetic operator fixture',
      grossRevenue: { label: 'gross revenue', amountMinor: '25000', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' },
      fees: [{ label: 'platform fee', amountMinor: '1000', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' }],
      costs: [{ label: 'materials', amountMinor: '5500', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' }],
      refunds: [{ label: 'refunds', amountMinor: '0', currency: 'EUR', status: 'assumption', asOf: '2026-10-26', source: 'synthetic operator fixture: explicit zero' }],
      timeMinutes: 180,
      liquidity: {
        startDate: '2026-10-26', endDate: '2026-10-28',
        initialCash: { label: 'opening cash', amountMinor: '15000', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' },
        minimumReserve: { label: 'reserve', amountMinor: '5000', currency: 'EUR', status: 'assumption', asOf: '2026-10-26', source: 'synthetic operator fixture' },
        events: [
          { id: 'fulfilment-1', kind: 'outflow', date: '2026-10-27', label: 'fulfilment', amountMinor: '11000', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' },
          { id: 'settlement-1', kind: 'inflow', date: '2026-10-27', label: 'settlement', amountMinor: '7000', currency: 'EUR', status: 'estimate', asOf: '2026-10-26', source: 'synthetic operator fixture' }
        ]
      }
    };
    const expectedEconomics = calculateEconomics(econScenario);
    const actualScenario = {
      reconciliationId: 'synthetic-actual-1', currency: 'EUR', asOf: '2026-10-26',
      imports: [{
        importId: 'operator-export-1', sourceSystem: 'synthetic-marketplace', accountScope: 'fixture-shop',
        sourceSha256: crypto.createHash('sha256').update(inputBytes).digest('hex'), sourceReceipt: 'immutable fixture input', importedAt: '2026-10-26T12:00:00Z',
        transactions: [
          { transactionId: 'sale-1', orderId: 'order-1', settlementId: 'settlement-1', kind: 'sale_receipt', amountMinor: '25000', currency: 'EUR', occurredAt: '2026-10-26T10:00:00Z', status: 'settled', evidenceRef: 'fixture row sale-1' },
          { transactionId: 'fee-1', orderId: 'order-1', settlementId: 'settlement-1', kind: 'platform_fee', amountMinor: '1000', currency: 'EUR', occurredAt: '2026-10-26T10:00:00Z', status: 'settled', evidenceRef: 'fixture row fee-1' },
          { transactionId: 'cost-1', orderId: 'order-1', settlementId: null, kind: 'fulfilment_cost', amountMinor: '5500', currency: 'EUR', occurredAt: '2026-10-26T10:01:00Z', status: 'settled', evidenceRef: 'fixture row cost-1' },
          { transactionId: 'refund-1', orderId: 'order-1', settlementId: 'settlement-1', kind: 'refund', amountMinor: '0', currency: 'EUR', occurredAt: '2026-10-26T10:02:00Z', status: 'settled', evidenceRef: 'fixture row refund-1' },
          { transactionId: 'payout-1', orderId: 'order-1', settlementId: 'settlement-1', kind: 'payout', amountMinor: '24000', currency: 'EUR', occurredAt: '2026-10-26T12:00:00Z', status: 'settled', evidenceRef: 'fixture row payout-1' }
        ]
      }],
      timeEntries: [{ entryId: 'time-1', orderId: 'order-1', category: 'production', minutes: 180, occurredAt: '2026-10-26T11:00:00Z', evidenceRef: 'fixture timer' }]
    };
    const expectedActual = reconcileEconomics(actualScenario);
    const econRows = [
      ['gross revenue', expectedEconomics.categoryTotals.grossRevenue.amount, 'currency amount', 'EUR', 'estimate', '2026-10-26', 'synthetic operator fixture'],
      ['fees total', expectedEconomics.categoryTotals.fees.amount, 'currency amount', 'EUR', 'estimate', '2026-10-26', 'As calculated from supplied components; completeness not verified'],
      ['costs total', expectedEconomics.categoryTotals.costs.amount, 'currency amount', 'EUR', 'estimate', '2026-10-26', 'As calculated from supplied components; completeness not verified'],
      ['refunds total', expectedEconomics.categoryTotals.refunds.amount, 'currency amount', 'EUR', expectedEconomics.refunds[0].status, '2026-10-26', 'Explicit operator-supplied zero'],
      ['net contribution', expectedEconomics.netContributionAmount.value, 'currency amount', 'EUR', expectedEconomics.calculationStatus, '2026-10-26', expectedEconomics.omittedCostCaveat],
      ['effective hourly amount', expectedEconomics.effectiveHourlyAmount.value, 'currency amount', 'EUR', expectedEconomics.calculationStatus, '2026-10-26', expectedEconomics.effectiveHourlyAmount.rounding],
      ['liquidity closing balance', expectedEconomics.liquidity.closingBalanceMinor, 'minor units', 'EUR', expectedEconomics.liquidity.status, '2026-10-26', expectedEconomics.liquidity.caveat],
      ['liquidity reserve shortfall', expectedEconomics.liquidity.shortfallToReserveMinor, 'minor units', 'EUR', expectedEconomics.liquidity.status, expectedEconomics.liquidity.earliestShortfallDate, expectedEconomics.liquidity.caveat],
      ['total time', '180', 'minutes', '', 'estimate', '2026-10-26', 'Synthetic operator fixture'],
      ['actual settled contribution', expectedActual.settledContribution.amount, 'currency amount', 'EUR', expectedActual.evidenceStatus, '2026-10-26', expectedActual.coverage],
      ['actual payout difference', expectedActual.payoutReconciliation[0].difference.amount, 'currency amount', 'EUR', expectedActual.evidenceStatus, '2026-10-26', expectedActual.resultSemantics],
      ['actual supplied time', String(expectedActual.totalTimeMinutes), 'minutes', '', expectedActual.evidenceStatus, '2026-10-26', expectedActual.sourceHandling]
    ];
    const turns = [];
    const tool = (id, name, args) => turns.push([
      { type: 'tool_start', index: 0, id, name },
      { type: 'tool_args', index: 0, chunk: JSON.stringify(args) },
      { type: 'done', finishReason: 'tool_calls' }
    ]);
    tool('offer-calculate', 'economics_calculate', econScenario);
    tool('offer-reconcile', 'economics_reconcile', actualScenario);
    for (const [name, content] of Object.entries(outputs)) tool('offer-write-' + name, 'fs_write', { path: 'offer-fixture/' + name, content });
    tool('offer-write-economics', 'fs_write_csv', {
      path: 'offer-fixture/economics.csv',
      columns: ['metric', 'value', 'unit', 'currency', 'status', 'as_of', 'notes'], rows: econRows
    });
    for (const name of ['offer.md', 'economics.csv', 'rights-and-policy.md', 'pilot-plan.md']) tool('offer-read-' + name, 'fs_read', { path: 'offer-fixture/' + name });
    turns.push([{ type: 'text', delta: 'Synthetic offer dossier saved and read back; no commercial outcome is claimed.' }, { type: 'done', finishReason: 'stop' }]);
    const offerBus = A.makeBus(), offerSeq = A.collectBus(offerBus, events.names()), offerEmit = makeEmitter(offerBus, () => {});
    const dp = makeReplayProvider({ models: fixture.models, turns });
    const observedWrites = [];
    const offerArtifacts = makeArtifactCollector();
    let calculationResult = null, reconciliationResult = null;
    const offerDispatch = async (call, ctx) => {
      const name = fromWire.get(call.name) || call.name;
      const args = call.args || {};
      const dispatched = await dispatch(call, ctx);
      if (name === 'economics.calculate') calculationResult = dispatched;
      if (name === 'economics.reconcile') reconciliationResult = dispatched;
      if (name === 'fs.write' || name === 'fs.write_csv') {
        observedWrites.push({ name, args, result: dispatched });
        offerArtifacts.observe({ toolName: name, args, result: dispatched });
      }
      return dispatched;
    };
    const result = await runAgentLoop({ messages: [{ role: 'user', content: task }], provider: dp, emit: offerEmit,
      cost: makeCostEngine({ priceOf: dp.priceOf }), tools: toolDefs, dispatch: offerDispatch, capCtx,
      model: 'replay/model', agentId: 'agent', runId: 'offer-economics-fixture',
      limits: { maxIters: 12, maxCostUsd: 1 }, clock: { now: () => 0 }
    });
    A.eq(result.reason, 'done', 'offer dossier completes through the normal dispatcher');
    const actualCalls = offerSeq.filter(e => e.name === 'agent.tool_call').map(e => fromWire.get(e.payload.name) || e.payload.name);
    A.eq(actualCalls, ['economics.calculate', 'economics.reconcile', 'fs.write', 'fs.write', 'fs.write', 'fs.write_csv', 'fs.read', 'fs.read', 'fs.read', 'fs.read'], 'planning and actual arithmetic precede exactly four approved artifact writes and four read-backs');
    const results = offerSeq.filter(e => e.name === 'agent.tool_result').map(e => e.payload);
    A.eq(results.length, 10, 'both calculators and every dossier write/read have paired results');
    A.ok(results.every(r => r.isError === false), 'all offer dossier filesystem operations succeed');
    A.eq(observedWrites.length, 4, 'exactly four production writer calls return receipts');
    A.ok(observedWrites.every(x => x.result.receipt && x.result.receipt.state === 'read-back-verified' && x.result.receipt.path === x.args.path), 'each writer returns a matching read-back-verified receipt');
    for (const [name, content] of Object.entries(outputs)) A.eq(await fsp.readFile(path.join(ROOT, 'agent', 'offer-fixture', name), 'utf8'), content, 'verified artifact is persisted: ' + name);
    const csv = await fsp.readFile(path.join(ROOT, 'agent', 'offer-fixture', 'economics.csv'), 'utf8');
    A.ok(calculationResult && calculationResult.ok, 'production dispatcher calculates the supplied scenario before CSV creation');
    A.eq(JSON.parse(calculationResult.content), expectedEconomics, 'dispatcher returns every exact arithmetic field and caveat from calculator');
    A.ok(reconciliationResult && reconciliationResult.ok, 'production dispatcher reconciles the supplied actual export before CSV creation');
    A.eq(JSON.parse(reconciliationResult.content), expectedActual, 'dispatcher returns the complete bounded actual reconciliation and caveats');
    A.ok(csv.startsWith('metric,value,unit,currency,status,as_of,notes\r\n') && csv.includes('gross revenue,250.00,currency amount,EUR,estimate'), 'CSV retains operator-supplied scenario inputs');
    A.ok(csv.includes('net contribution,185.00,currency amount,EUR,assumption') && csv.includes('effective hourly amount,61.67,currency amount,EUR,assumption'), 'CSV rows agree with exact dispatcher arithmetic, conservative status, and documented rounding');
    A.ok(csv.includes('refunds total,0.00,currency amount,EUR,assumption'), 'refund summary retains the operator-supplied assumption status');
    A.ok(csv.includes('liquidity closing balance,11000,minor units,EUR,assumption') && csv.includes('liquidity reserve shortfall,1000,minor units,EUR,assumption'), 'CSV artifact retains returned liquidity values and assumption status');
    A.ok(csv.includes('only supplied assumptions within this explicit horizon') && csv.includes('spending authorization'), 'CSV artifact retains liquidity limitations verbatim');
    A.ok(csv.includes('total time,180,minutes,,estimate') && csv.includes('cannot prove that all costs'), 'time units and completeness caveat are retained in the ledger');
    A.ok(csv.includes('actual settled contribution,185.00,currency amount,EUR,operator-supplied-unverified') && csv.includes('actual payout difference,0.00,currency amount,EUR,operator-supplied-unverified'), 'actual evidence is separately labelled and agrees with reconciliation');
    A.ok(csv.includes('supplied-rows-only-not-proof-of-ledger-completeness') && csv.includes('not bank/platform verification'), 'actual ledger retains coverage and verification limits');
    const artifactRows = offerArtifacts.list().sort((a, b) => a.path.localeCompare(b.path));
    A.eq(artifactRows.map(x => x.path), ['offer-fixture/economics.csv', 'offer-fixture/offer.md', 'offer-fixture/pilot-plan.md', 'offer-fixture/rights-and-policy.md'], 'actual artifact collector lists all four dossier files');
    for (const item of artifactRows) A.eq(item.bytes, (await fsp.readFile(path.join(ROOT, 'agent', item.path))).length, 'collector artifact byte count matches verified file: ' + item.path);
    A.ok(Buffer.compare(await fsp.readFile(inputPath), inputBytes) === 0, 'source fixture remains byte-identical');
    A.ok(!actualCalls.some(n => /channel\.send|web_search|web_fetch|browser|purchase|order|publish/i.test(n)), 'fixture performs no outreach, research, publishing or commerce side effect');
  }

  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) {}
  A.report('harness.integration.test');
})();
