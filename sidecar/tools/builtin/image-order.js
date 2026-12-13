'use strict';

// Read one named final from an existing agent workspace. No project grants or directory scans.
const { constants } = require('node:fs');
const { createHash } = require('node:crypto');
const { makeFsTools } = require('./fs.js');
const { inspectImageBytes } = require('../../image-file-inspection.js');

const limit = 8 * 1024 * 1024;
const id = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$', maxLength: 48 };
const dimension = { type: 'integer', minimum: 1, maximum: 8192 };
const namePattern = '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\\.(png|jpg|webp)$';
const schema = {
  type: 'object', additionalProperties: false,
  required: ['orderId', 'deliverableId', 'version', 'path', 'width', 'height', 'format', 'alpha'],
  properties: {
    orderId: id, deliverableId: id, version: id,
    path: { type: 'string', minLength: 1, maxLength: 240 },
    width: dimension, height: dimension, format: { type: 'string', enum: ['png', 'jpg', 'webp'] },
    alpha: { type: 'string', enum: ['required', 'not-required'] },
    proof: {
      type: 'object', additionalProperties: false,
      required: ['orderId', 'deliverableId', 'version', 'fileName', 'bytes', 'sha256'],
      properties: {
        orderId: id, deliverableId: id, version: id,
        fileName: { type: 'string', pattern: namePattern, maxLength: 86 },
        bytes: { type: 'integer', minimum: 1, maximum: limit },
        sha256: { type: 'string', pattern: '^[0-9a-f]{64}$', maxLength: 64 }
      }
    }
  }
};

function requireValid(value, spec) {
  const fail = () => { throw new Error('Invalid image order or proof'); };
  if (spec.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        spec.required.some(k => !Object.hasOwn(value, k))) fail();
    for (const k of Object.keys(value)) {
      if (!Object.hasOwn(spec.properties, k)) fail();
      requireValid(value[k], spec.properties[k]);
    }
  } else if (spec.type === 'integer') {
    if (!Number.isInteger(value) || value < spec.minimum || value > spec.maximum) fail();
  } else if (typeof value !== 'string' || value.length > spec.maxLength ||
      (spec.pattern && !new RegExp(spec.pattern).test(value)) || (spec.enum && !spec.enum.includes(value))) fail();
}

function checkPath(path) {
  const parts = path.split('/');
  if (parts.length > 10 || !new RegExp(namePattern).test(parts.at(-1)) ||
      parts.slice(0, -1).some(p => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(p)) ||
      parts.some(p => /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) {
    throw new Error('Use a relative workspace image path with simple names');
  }
  return parts;
}

function stable(a, b) {
  return b.isFile() && b.nlink === 1 && ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(k => a[k] === b[k]);
}

function makeImageOrderTools({ fsp, pathMod: P, root }) {
  // Reuse Cabinet containment without mkdir on a missing workspace.
  const environment = { ensureWorkspace: aid => P.join(root, aid) };
  const { workspaceRoot } = makeFsTools({ fsp, pathMod: P, root, environment })._internals;

  async function snapshot(agentId, parts, signal) {
    // Validate components before realpath so a static junction cannot redirect the probe.
    const base = await workspaceRoot(agentId);
    const abs = P.join(base, ...parts);
    async function checkChain() {
      let dir = base;
      for (const part of ['', ...parts.slice(0, -1)]) {
        dir = P.join(dir, part);
        if (!(await fsp.lstat(dir)).isDirectory()) throw Error();
      }
      const stat = await fsp.lstat(abs);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > limit ||
          P.relative(await fsp.realpath(root), await fsp.realpath(abs)) !== P.join(agentId, ...parts)) throw Error();
      return stat;
    }
    const before = await checkChain();
    signal?.throwIfAborted();
    const handle = await fsp.open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      if (!stable(before, await handle.stat())) throw Error();
      const bytes = Buffer.alloc(before.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== before.size || !stable(before, await handle.stat()) || !stable(before, await checkChain())) throw Error();
      return bytes.subarray(0, offset);
    } finally { await handle.close(); }
  }

  async function run(args, ctx) {
    requireValid(args, schema);
    const parts = checkPath(args.path);
    if (!ctx || typeof ctx.agentId !== 'string' || !ctx.agentId || ctx.projectRoot) throw Error('Private agent workspace required');
    if (busy) throw Error('Image inspection in progress. Retry later.');
    busy = true;
    try {
      ctx.signal?.throwIfAborted();
      const bytes = await snapshot(ctx.agentId, parts, ctx.signal);
      const measured = await inspectImageBytes(bytes);
      ctx.signal?.throwIfAborted();
      const actual = { fileName: parts.at(-1), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...measured };
      const mismatches = ['width', 'height', 'format'].filter(k => args[k] !== actual[k]);
      if (!actual.fileName.endsWith('.' + actual.format)) mismatches.push('extension');
      if (args.alpha === 'required' && !actual.hasTransparency) mismatches.push('transparency');
      if (args.proof) {
        for (const k of ['orderId', 'deliverableId', 'version']) if (args.proof[k] !== args[k]) mismatches.push(k);
        for (const k of ['fileName', 'bytes', 'sha256']) if (args.proof[k] !== actual[k]) mismatches.push(k);
      }
      const state = mismatches.length ? 'MISMATCH' : args.proof ? 'MATCH' : 'MEASURED';
      const report = {
        state, orderId: args.orderId, deliverableId: args.deliverableId, version: args.version, path: args.path,
        actual, mismatches, proofSupplied: !!args.proof,
        boundary: 'Snapshot only. Human review of text, appearance, product fidelity, privacy, rights and final approval remains required. No delivery authority.'
      };
      return { content: JSON.stringify(report), summary: 'Image file inspection ' + state };
    } catch (_) {
      ctx.signal?.throwIfAborted();
      throw Error('Cannot inspect this workspace file. Check access, stability, image format and size limits.');
    } finally { busy = false; }
  }

  return { register(registry) {
    registry.register({
      name: 'image.order.inspect', capability: 'cabinet', scope: 'read', requiresConsent: false,
      timeoutMs: 15000, requiresCompleteOutput: true, schema, run,
      description: 'Inspect one existing static PNG, JPG or WebP in the agent workspace (simple relative path, 8 MiB, 16 MP, 8192 px/side). Supply order dimensions, format and alpha requirement. Include independent final proof for MATCH. MEASURED alone never verifies a version. No writes or approval.'
    });
    return registry;
  } };
}

// One native decode at a time across per-run registries, even while a timed-out call unwinds.
let busy = false;
module.exports = { makeImageOrderTools };
