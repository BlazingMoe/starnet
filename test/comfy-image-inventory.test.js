'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { inspectComfyImages } = require('../sidecar/comfy-image-inventory');

const categories = ['checkpoints', 'diffusion_models', 'unet', 'loras', 'vae', 'upscale_models', 'text_encoders'];

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comfy-private-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const desktopRoot = path.join(root, 'desktop-secret');
  const modelsRoot = path.join(root, 'models-secret');
  await fs.mkdir(desktopRoot);
  await fs.mkdir(modelsRoot);
  await fs.writeFile(path.join(desktopRoot, 'ComfyUI.exe'), 'x');
  for (const category of categories) await fs.mkdir(path.join(modelsRoot, category));
  return { root, desktopRoot, modelsRoot };
}

test('reports only aggregate nonempty safetensors counts and separates base from support', async (t) => {
  const config = await fixture(t);
  await fs.mkdir(path.join(config.modelsRoot, 'checkpoints', 'nested', 'deeper'), { recursive: true });
  await fs.writeFile(path.join(config.modelsRoot, 'checkpoints', 'nested', 'private.safetensors'), 'x');
  await fs.writeFile(path.join(config.modelsRoot, 'checkpoints', 'nested', 'deeper', 'another.SAFETENSORS'), 'x');
  await fs.writeFile(path.join(config.modelsRoot, 'checkpoints', 'empty.safetensors'), '');
  await fs.writeFile(path.join(config.modelsRoot, 'checkpoints', 'other.ckpt'), 'x');
  await fs.writeFile(path.join(config.modelsRoot, 'loras', 'private.safetensors'), 'x');
  const result = await inspectComfyImages(config);
  assert.equal(result.status, 'complete');
  assert.equal(result.desktop.executable, 'present');
  assert.equal(result.models.base.checkpoints, 2);
  assert.equal(result.models.support.loras, 1);
  assert.doesNotMatch(JSON.stringify(result), /secret|private|another|empty|\.safetensors/i);
});

test('handles absent or invalid configuration without exposing values', async () => {
  assert.equal((await inspectComfyImages()).status, 'not_configured');
  for (const config of [
    { desktopRoot: 'relative-secret', modelsRoot: 'relative-secret' },
    { desktopRoot: path.parse(process.cwd()).root, modelsRoot: path.parse(process.cwd()).root },
    { desktopRoot: '\\\\server\\share', modelsRoot: '\\\\server\\share' },
    { desktopRoot: '/private/../secret', modelsRoot: '/private/../secret' },
  ]) {
    const result = await inspectComfyImages(config);
    assert.equal(result.status, 'invalid_config');
    assert.doesNotMatch(JSON.stringify(result), /secret|server|share/);
  }
});

test('reports missing roots, missing categories and depth limits', async (t) => {
  const config = await fixture(t);
  assert.equal((await inspectComfyImages({ ...config, modelsRoot: path.join(config.root, 'missing') })).status, 'inaccessible');
  await fs.rm(path.join(config.modelsRoot, 'vae'), { recursive: true });
  await fs.rm(path.join(config.desktopRoot, 'ComfyUI.exe'));
  await fs.mkdir(path.join(config.modelsRoot, 'unet', 'a', 'b', 'c'), { recursive: true });
  await fs.writeFile(path.join(config.modelsRoot, 'unet', 'a', 'b', 'c', 'hidden.safetensors'), 'x');
  const result = await inspectComfyImages(config);
  assert.equal(result.status, 'partial');
  assert.equal(result.desktop.executable, 'missing');
  assert.equal(result.models.base.unet, 0);
});

test('caps the total directory entries inspected', async (t) => {
  const config = await fixture(t);
  for (let i = 0; i < 260; i += 1) {
    await fs.writeFile(path.join(config.modelsRoot, 'checkpoints', `${i}.safetensors`), 'x');
  }
  const result = await inspectComfyImages(config);
  assert.equal(result.status, 'truncated');
  assert.equal(result.models.base.checkpoints, 256);
  assert.equal(result.models.support.loras, 0);
});

test('rejects configured links and skips linked model directories and files', async (t) => {
  const config = await fixture(t);
  const outside = path.join(config.root, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.safetensors'), 'x');
  const linked = path.join(config.root, 'linked');
  try {
    await fs.symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
    await fs.symlink(outside, path.join(config.modelsRoot, 'checkpoints', 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip('link creation unavailable');
    throw error;
  }
  assert.equal((await inspectComfyImages({ ...config, modelsRoot: linked })).status, 'inaccessible');
  const result = await inspectComfyImages(config);
  assert.equal(result.status, 'partial');
  assert.equal(result.models.base.checkpoints, 0);
  assert.doesNotMatch(JSON.stringify(result), /outside|secret|escape/);
});
