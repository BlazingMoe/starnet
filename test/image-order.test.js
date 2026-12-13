'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const P = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { makeImageOrderTools } = require('../sidecar/tools/builtin/image-order.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { resolveTools } = require('../sidecar/capability/resolve.js');
const { makeCapCtx } = require('../sidecar/capability/capGate.js');

async function main(root) {
  const name = 'image.order.inspect';
  const createRegistry = io => makeImageOrderTools({ fsp: io, pathMod: P, root }).register(makeRegistry());
  const registry = createRegistry(fsp);
  const station = { agents: { a: { room: 'desk' } }, rooms: { desk: { objects: [{ objectType: 'computer' }] } } };
  const grants = disabledCaps => resolveTools('a', station, null, { disabledCaps });
  const call = (args, ctx = makeCapCtx(grants()), reg = registry) => reg.dispatch({ id: 'check', name, args }, ctx);
  const deny = async (...input) => {
    const result = await call(...input);
    assert.ok(result.isError, result.content);
    assert.ok(!result.content.includes(P.basename(root)));
  };
  const read = async args => {
    const result = await call(args);
    assert.ok(result.ok, result.content);
    return JSON.parse(result.content);
  };
  const ids = { orderId: 'demo-17', deliverableId: 'logo', version: 'v2' };
  const args = { ...ids, path: 'orders/logo.png', width: 2, height: 1, format: 'png', alpha: 'required' };
  const dir = P.join(root, 'a', 'orders');
  await fsp.mkdir(dir, { recursive: true });
  const file = P.join(dir, 'logo.png');
  const bytes = await sharp(Buffer.from([40, 20, 10, 255, 0, 0, 0, 0]), { raw: { width: 2, height: 1, channels: 4 } }).png().toBuffer();
  const proof = { ...ids, fileName: 'logo.png', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  await fsp.writeFile(file, bytes);
  await deny(args);
  station.rooms.desk.objects.push({ objectType: 'cabinet' });
  assert.ok(grants().deferred.includes(name));
  await deny(args, makeCapCtx(grants({ cabinet: true })));
  await deny(args, makeCapCtx(grants(), { projectRoot: dir }));
  await deny(args, makeCapCtx(grants(), { agentId: 'other' }));
  assert.deepEqual(await fsp.readdir(root), ['a']);
  for (const app of ['../frontend/app', '../website/app/app']) {
    assert.equal(require(app + '/toolprops.js').toolPropType(name), 'cabinet');
    const recipe = require(app + '/recipe-catalog/business.js').find(r => r.id === 'fiverr-manual-handoff');
    assert.ok(recipe.task.includes(name) && recipe.task.includes('evidence-only') && recipe.task.includes('except MATCH'));
  }
  const measurement = await read(args);
  assert.equal(measurement.state, 'MEASURED');
  assert.equal(measurement.proofSupplied, false);
  assert.equal(measurement.actual.hasTransparency, true);
  assert.equal(measurement.actual.sha256, proof.sha256);
  const match = await read({ ...args, proof });
  assert.equal(match.state, 'MATCH');
  assert.deepEqual(match.mismatches, []);
  assert.match(match.boundary, /Human review/);
  assert.deepEqual(await fsp.readFile(file), bytes);
  // Registries are created per run. A second agent run must not double the native decode budget.
  let release, started;
  const opened = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const paused = createRegistry({ ...fsp, async open(...params) {
    started();
    await gate;
    return fsp.open(...params);
  } });
  const controller = new AbortController();
  const active = paused.get(name).run(args, { agentId: 'a', signal: controller.signal });
  await Promise.race([opened, active]);
  try { await assert.rejects(registry.get(name).run(args, { agentId: 'a' }), /in progress/); }
  finally { controller.abort(); release(); }
  await assert.rejects(active, { name: 'AbortError' });
  assert.equal((await read(args)).state, 'MEASURED');
  for (const [field, value] of Object.entries({ orderId: 'other', deliverableId: 'cover', version: 'v3', fileName: 'copy.png', bytes: 42, sha256: '0'.repeat(64) })) {
    const result = await read({ ...args, proof: { ...proof, [field]: value } });
    assert.equal(result.state, 'MISMATCH');
    assert.deepEqual(result.mismatches, [field]);
  }
  assert.deepEqual((await read({ ...args, width: 4, height: 3, format: 'jpg' })).mismatches, ['width', 'height', 'format']);
  await fsp.writeFile(P.join(dir, 'fake.jpg'), bytes);
  assert.deepEqual((await read({ ...args, path: 'orders/fake.jpg' })).mismatches, ['extension']);
  for (const path of ['../a/orders/logo.png', '/orders/logo.png', 'C:/logo.png', '\\\\server\\logo.png', 'orders/logo.png:copy', 'aux.png', 'a//logo.png', 'orders/con/logo.png', 'missing.png']) {
    await deny({ ...args, path });
  }
  for (const invalid of [{ proof: { bytes: 42 } }, { proof: { ...proof, sha256: 'fake' } }, { version: '../bad' }, { width: 0 }, { alpha: 'unknown' }, { url: 'https://example.invalid' }]) {
    await deny({ ...args, ...invalid });
  }
  await fsp.link(file, P.join(root, 'copy.png'));
  await deny(args);
  await fsp.unlink(P.join(root, 'copy.png'));
  await fsp.symlink(dir, P.join(root, 'a', 'linked'), 'junction');
  await deny({ ...args, path: 'linked/logo.png' });
  let closed = false;
  const changing = createRegistry({ ...fsp, async open(...params) {
    const handle = await fsp.open(...params);
    return {
      stat: () => handle.stat(),
      async read(...readArgs) {
        const result = await handle.read(...readArgs);
        await fsp.appendFile(file, 'x');
        return result;
      },
      async close() { await handle.close(); closed = true; }
    };
  } });
  await deny(args, makeCapCtx(grants()), changing);
  assert.ok(closed);
  await deny(args);
  await fsp.writeFile(file, await sharp(bytes).flatten().png().toBuffer());
  const replaced = await read({ ...args, proof });
  assert.equal(replaced.state, 'MISMATCH');
  assert.ok(replaced.mismatches.includes('transparency') && replaced.mismatches.includes('sha256'));
  assert.equal((await read({ ...args, alpha: 'not-required' })).state, 'MEASURED');
}

(async () => {
  const root = await fsp.mkdtemp(P.join(os.tmpdir(), 'moe-image-inspection-'));
  try { await main(root); console.log('image-order: passed'); }
  finally { await fsp.rm(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
