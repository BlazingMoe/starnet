'use strict';
const { inspectComfyImages } = require('../../comfy-image-inventory.js');

function makeExternalToolTools({ governor, comfyImages } = {}) {
  if (!governor || typeof governor.inspect !== 'function') throw Error('external-tools requires a governor');
  const inspectTool = {
    name: 'external.tools.inspect', capability: 'studio', scope: 'read',
    requiresConsent: false, network: false, timeoutMs: 5000,
    description: 'Inspect optional production tools, resource limits and configured ComfyUI image model counts. File presence cannot establish compatibility, licensing or readiness. No launch or download.',
    schema: { type: 'object', additionalProperties: false, properties: {} },
    run: async (args = {}) => {
      if (!args || typeof args !== 'object' || Array.isArray(args) || Reflect.ownKeys(args).length)
        throw Error('Tool inspection accepts no arguments');
      const { mode, policy, active, resources, tools, caveat } = governor.inspect();
      const inventory = await inspectComfyImages(comfyImages);
      const report = { mode, policy, active: active ? { id: active.id } : null,
        resources, tools, caveat, comfyImages: { ...inventory,
          review: 'Candidate counts only. Runtime, GPU fit, model compatibility and commercial rights are unverified.' } };
      return { content: JSON.stringify(report), summary: 'Optional tools inspected. ComfyUI image inventory ' + inventory.status };
    }
  };
  return { tools: [inspectTool], inspectTool, register(reg) { reg.register(inspectTool); return reg; } };
}
module.exports={makeExternalToolTools};
