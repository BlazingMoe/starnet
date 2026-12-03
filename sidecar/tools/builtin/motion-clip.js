/* Pure synthetic motion package. No IO, providers, renderer, clock or randomness. */
'use strict';
const DEFAULT_SCENES = Object.freeze([
  Object.freeze({ title: 'Find your form.', caption: 'An invented idea takes shape.', duration: 4 }),
  Object.freeze({ title: 'Make room for clarity.', caption: 'Type. Colour. A little movement.', duration: 4 }),
  Object.freeze({ title: 'Lumen Cairn', caption: 'A synthetic studio concept.', duration: 4 })
]);
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Reflect.ownKeys(value).some(k => !allowed.includes(k) || !Object.getOwnPropertyDescriptor(value, k).hasOwnProperty('value'))) throw new Error('Unsupported motion input');
}
function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid synthetic scene text');
  return value;
}
function escapeHtml(value) { return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function prepare(input) {
  fields(input, ['format', 'scenes']);
  const format = input.format;
  if (!['portrait', 'landscape'].includes(format)) throw new Error('Choose portrait or landscape');
  const supplied = input.scenes === undefined ? DEFAULT_SCENES : input.scenes;
  if (!Array.isArray(supplied) || supplied.length < 1 || supplied.length > 5 || Object.keys(supplied).length !== supplied.length) throw new Error('Supply 1 to 5 scenes');
  let totalMs = 0;
  const scenes = Array.from(supplied, (scene, index) => {
    fields(scene, ['title', 'caption', 'duration']);
    const title = text(scene.title, 64), caption = text(scene.caption, 120), duration = scene.duration;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 1 || duration > 10 || Math.abs(duration * 1000 - Math.round(duration * 1000)) > 1e-8) throw new Error('Duration must be 1–10 seconds in whole milliseconds');
    const durationMs = Math.round(duration * 1000), startMs = totalMs; totalMs += durationMs;
    return { index, title, caption, startMs, endMs: totalMs, durationMs };
  });
  if (totalMs > 20000) throw new Error('Clip exceeds 20 seconds');
  const timeline = { version: 1, status: 'SYNTHETIC_DRAFT_NOT_RENDERED', identity: 'Lumen Cairn — fictional studio', format,
    width: format === 'portrait' ? 405 : 720, height: format === 'portrait' ? 720 : 405,
    durationMs: totalMs, scenes };
  const json = JSON.stringify(timeline, null, 2) + '\n';
  // Script data is separate from executable code; escape all HTML script terminators.
  const data = json.replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>Lumen Cairn — synthetic motion draft</title>
<style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#101b22;color:#f8eedb;font:16px system-ui}main{max-width:760px;margin:auto}h1{font-size:20px}#stage{width:100%;max-width:${timeline.width}px;aspect-ratio:${timeline.width}/${timeline.height};background:#e8e4d7;color:#15292b;position:relative;overflow:hidden;container-type:inline-size;margin:24px auto}.brand{position:absolute;top:7%;left:8%;font-size:3cqw;letter-spacing:.18em;text-transform:uppercase}.shape{position:absolute;width:62%;aspect-ratio:1;border:2px solid #34706e;border-radius:50%;right:-18%;top:20%;background:#c9dc71}.copy{position:absolute;left:8%;right:8%;top:35%}#title{font:600 10cqw/.98 Georgia,serif;letter-spacing:-.05em;margin:0;overflow-wrap:anywhere}#caption{font-size:3.7cqw;max-width:85%;overflow-wrap:anywhere}.stamp{position:absolute;bottom:6%;left:8%;font-size:2.6cqw;letter-spacing:.1em}button,input{font:inherit}button{padding:10px 20px;background:#d6e47d;color:#15292b;border:0;border-radius:4px}button:disabled{opacity:.6}button:focus-visible,input:focus-visible{outline:3px solid #f5ba66;outline-offset:4px}.controls{display:flex;gap:16px;flex-wrap:wrap;align-items:center}input{flex:1;min-width:120px}li{margin:12px 0}#status{min-height:1.5em}@media(prefers-reduced-motion:reduce){.shape{transform:none!important}}</style></head>
<body><main><h1>Synthetic motion draft · Lumen Cairn</h1><p>Fictional typography and shapes. Local HTML preview only — not MP4, rendered video, or approved delivery.</p>
<div id="stage" role="img" aria-label="Synthetic scene"><div class="brand">Lumen Cairn / studio concept</div><div class="shape" aria-hidden="true"></div><div class="copy"><h2 id="title">${escapeHtml(scenes[0].title)}</h2><p id="caption">${escapeHtml(scenes[0].caption)}</p></div><div class="stamp">SYNTHETIC DRAFT / NOT RENDERED</div></div>
<div class="controls"><button id="play" type="button" aria-pressed="false">Play</button><label for="scrub">Time (seconds)</label><input id="scrub" type="range" min="0" max="${totalMs / 1000}" step="0.001" value="0"><output id="time" for="scrub">0.000 s</output></div><p id="status" role="status">Paused. Scrub to inspect any frame.</p>
<details><summary>Scene transcript and no-script fallback</summary><ol>${scenes.map(s => `<li><strong>${escapeHtml(s.title)}</strong> — ${escapeHtml(s.caption)} (${s.startMs / 1000}–${s.endMs / 1000} s)</li>`).join('')}</ol></details><noscript>Playback needs JavaScript. All scene text is available in the transcript.</noscript></main>
<script id="timeline" type="application/json">${data}</script>
<script>(function(){'use strict';
const timeline=JSON.parse(document.getElementById('timeline').textContent), stage=document.getElementById('stage'), title=document.getElementById('title'), caption=document.getElementById('caption'), shape=document.querySelector('.shape'), scrub=document.getElementById('scrub'), output=document.getElementById('time'), play=document.getElementById('play'), status=document.getElementById('status'), reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
let seconds=0, playing=false, frame=null, previous=null;
function seek(value){if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError('Finite seconds required');seconds=Math.max(0,Math.min(timeline.durationMs/1000,value));const ms=seconds*1000, scene=timeline.scenes.find(s=>ms<s.endMs)||timeline.scenes[timeline.scenes.length-1], progress=Math.max(0,Math.min(1,(ms-scene.startMs)/scene.durationMs)), eased=progress*progress*(3-2*progress);title.textContent=scene.title;caption.textContent=scene.caption;shape.style.transform='translateX('+(-eased*24)+'%) rotate('+(eased*90)+'deg) scale('+(0.8+eased*0.2)+')';stage.dataset.scene=String(scene.index);stage.dataset.progress=progress.toFixed(6);stage.setAttribute('aria-label',scene.title+'. '+scene.caption);scrub.value=String(seconds);output.textContent=seconds.toFixed(3)+' s';return {seconds:seconds,scene:scene.index,progress:progress};}
function pause(){playing=false;if(frame!==null)cancelAnimationFrame(frame);frame=null;previous=null;play.textContent='Play';play.setAttribute('aria-pressed','false');}
function tick(now){if(!playing)return;const delta=previous===null?0:(now-previous)/1000;previous=now;seek(seconds+delta);if(seconds>=timeline.durationMs/1000){pause();status.textContent='Preview ended.';return;}frame=requestAnimationFrame(tick);}
play.addEventListener('click',()=>{if(playing){pause();status.textContent='Paused.';return;}if(reduced.matches)return;if(seconds>=timeline.durationMs/1000)seek(0);playing=true;previous=null;play.textContent='Pause';play.setAttribute('aria-pressed','true');status.textContent='Playing local preview.';frame=requestAnimationFrame(tick);});
scrub.addEventListener('input',()=>{pause();seek(Number(scrub.value));status.textContent='Paused at selected frame.';});
function preference(){pause();play.disabled=reduced.matches;status.textContent=reduced.matches?'Reduced motion: playback disabled. Scrub or read the transcript.':'Paused. Scrub to inspect any frame.';seek(seconds);}
reduced.addEventListener('change',preference);document.addEventListener('visibilitychange',()=>{if(document.hidden){pause();status.textContent='Paused while hidden.';}});
window.seek=function(value){pause();const result=seek(value);status.textContent='Paused at selected frame.';return result;};preference();
})();</script></body></html>`;
  const readme = '# Synthetic motion draft\n\nLumen Cairn is a fixed fictional studio identity. Supplied scene text must be invented, approved synthetic copy, never real company content. Typography and CSS shapes only; no external assets, network, storage, providers or rendering.\n\nFiles: index.html (local preview), timeline.json (bounded editable source), README.md. This is NOT an MP4, rendered acceptance, customer approval or proven HyperFrames-compatible package.\n\nOpen index.html locally. Play/Pause and the keyboard-accessible time slider inspect the preview. Reduced motion disables playback and shape transforms; manual seeking and the full transcript remain available. No autoplay. Without JavaScript, the first scene and transcript remain readable.\n\nDeterministic frame API: window.seek(seconds) pauses playback, rejects non-finite/non-number values, clamps to [0, duration], and returns {seconds, scene, progress}. Scene intervals are start-inclusive/end-exclusive; the final endpoint holds the last scene at progress 1. Frames depend only on the supplied seconds, timeline and reduced-motion preference, not elapsed playback history. Browser animation timing is used only after explicit Play. No audio. Preview dimensions are at most 720 pixels on either axis. Font rasterization may differ between systems.\n\nEdit scenes by calling motion.clip.prepare again with format portrait or landscape and 1–5 scenes {title, caption, duration}. Duration is 1–10 seconds in whole milliseconds; total at most 20 seconds. Editing timeline.json alone does not update the embedded HTML timeline. Re-export all three files through consent-gated fs.write and exact fs.read comparison. File verification is separate from human visual/playback review, which remains pending. Rendering, codecs, fonts, platform acceptance and HyperFrames integration are not tested or authorized by this package.\n';
  return { files: { 'index.html': html, 'timeline.json': json, 'README.md': readme }, timeline, limits: { rendered: false, network: false, externalAssets: false, maxDurationSeconds: 20, maxScenes: 5 } };
}
const tool = { name: 'motion.clip.prepare', capability: 'cabinet', scope: 'read', requiresConsent: false, timeoutMs: 5000,
  description: 'Prepare a synthetic Lumen Cairn motion draft with bounded invented scene text, typography and shapes. Pure; no IO or rendering. Returns index.html, timeline.json and README.md for ordinary consent-gated fs.write and fs.read verification. Not MP4 or proven HyperFrames format.',
  schema: { type: 'object', additionalProperties: false, required: ['format'], properties: { format: { type: 'string', enum: ['portrait', 'landscape'] }, scenes: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'object', additionalProperties: false, required: ['title', 'caption', 'duration'], properties: { title: { type: 'string', minLength: 1, maxLength: 64 }, caption: { type: 'string', minLength: 1, maxLength: 120 }, duration: { type: 'number', minimum: 1, maximum: 10 } } } } } },
  run: async args => ({ content: JSON.stringify(prepare(args)), summary: 'Synthetic motion draft prepared; not rendered or written' }) };
function makeMotionClipTools() { return { tool, register(reg) { reg.register(tool); return reg; } }; }
module.exports = { prepare, makeMotionClipTools };
