'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const BASE = ['checkpoints', 'diffusion_models', 'unet'];
const SUPPORT = ['loras', 'vae', 'upscale_models', 'text_encoders'];
const LIMIT = 256;
const MAX_DEPTH = 2;

// Accept only native absolute paths, excluding roots, network/device syntax and
// dot segments. Checking each component prevents following configured links.
function localPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) return false;
  if (/^(?:\\\\|\/\/)/.test(value) || !path.isAbsolute(value)) return false;
  const parsed = path.parse(value);
  if (path.resolve(value) === parsed.root) return false;
  if (value.slice(parsed.root.length).split(/[\\/]+/).some((part) => part === '.' || part === '..')) return false;
  if (process.platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(value)) return false;
  return true;
}

async function safeDirectory(value) {
  const resolved = path.resolve(value);
  const root = path.parse(resolved).root;
  let current = root;
  try {
    const rootStat = await fs.lstat(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return false;
    for (const component of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, component);
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function inspectComfyImages({ desktopRoot, modelsRoot } = {}) {
  const result = {
    status: 'not_configured',
    desktop: { executable: 'inaccessible' },
    models: {
      base: Object.fromEntries(BASE.map((name) => [name, 0])),
      support: Object.fromEntries(SUPPORT.map((name) => [name, 0])),
    },
  };
  if (desktopRoot == null && modelsRoot == null) return result;
  if (!localPath(desktopRoot) || !localPath(modelsRoot)) {
    result.status = 'invalid_config';
    return result;
  }
  if (!await safeDirectory(desktopRoot) || !await safeDirectory(modelsRoot)) {
    result.status = 'inaccessible';
    return result;
  }

  let partial = false;
  let truncated = false;
  let entries = 0;
  try {
    const stat = await fs.lstat(path.join(desktopRoot, 'ComfyUI.exe'));
    result.desktop.executable = stat.isFile() && !stat.isSymbolicLink() ? 'present' : 'missing';
  } catch (error) {
    result.desktop.executable = error.code === 'ENOENT' ? 'missing' : 'inaccessible';
  }
  if (result.desktop.executable !== 'present') partial = true;

  async function scan(directory, depth, counts, category) {
    let dir;
    try {
      // Recheck all ancestors before opening each directory, including category
      // roots, so a configured or discovered link is never intentionally used.
      if (!await safeDirectory(directory)) { partial = true; return; }
      dir = await fs.opendir(directory);
      for await (const entry of dir) {
        entries += 1;
        const child = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) {
          partial = true;
        } else if (entry.isDirectory()) {
          if (entries >= LIMIT) { truncated = true; break; }
          if (depth < MAX_DEPTH) await scan(child, depth + 1, counts, category);
          else partial = true;
        } else if (entry.isFile() && /\.safetensors$/i.test(entry.name)) {
          try {
            const stat = await fs.lstat(child);
            if (stat.isFile() && !stat.isSymbolicLink() && stat.size > 0) counts[category] += 1;
            else if (stat.isSymbolicLink()) partial = true;
          } catch { partial = true; }
        }
        if (entries >= LIMIT) { truncated = true; break; }
      }
    } catch { partial = true; }
  }

  for (const [categories, counts] of [[BASE, result.models.base], [SUPPORT, result.models.support]]) {
    for (const category of categories) {
      if (truncated) break;
      await scan(path.join(modelsRoot, category), 0, counts, category);
    }
    if (truncated) break;
  }
  result.status = truncated ? 'truncated' : partial ? 'partial' : 'complete';
  return result;
}

module.exports = { inspectComfyImages };
