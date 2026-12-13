'use strict';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 16000000;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const invalid = () => { throw new Error('Image inspection failed'); };

function crc32(bytes, start, end) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Validate container boundaries before handing any bytes to a native decoder.
function sniff(bytes) {
  if (bytes.subarray(0, 8).equals(PNG)) {
    let offset = 8;
    let data = false;
    let header = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + 12 + length;
      if (end > bytes.length) invalid();
      const type = bytes.toString('latin1', offset + 4, offset + 8);
      if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes, offset + 4, end - 4) !== bytes.readUInt32BE(end - 4)) invalid();
      if (!header && (type !== 'IHDR' || length !== 13)) invalid();
      if (type === 'IHDR') { if (header) invalid(); header = true; }
      if (['acTL', 'fcTL', 'fdAT'].includes(type)) invalid();
      if (type === 'IDAT') data = true;
      if (type === 'IEND') {
        if (length !== 0 || !data || end !== bytes.length) invalid();
        return 'png';
      }
      offset = end;
    }
    invalid();
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    if (bytes.readUInt32LE(4) + 8 !== bytes.length) invalid();
    let offset = 12;
    let images = 0;
    while (offset + 8 <= bytes.length) {
      const type = bytes.toString('ascii', offset, offset + 4);
      const length = bytes.readUInt32LE(offset + 4);
      const end = offset + 8 + length;
      if (end + (length & 1) > bytes.length || ((length & 1) && bytes[end] !== 0)) invalid();
      if (type === 'ANIM' || type === 'ANMF') invalid();
      if (type === 'VP8X' && (length !== 10 || (bytes[offset + 8] & 2))) invalid();
      if (type === 'VP8 ' || type === 'VP8L') images++;
      offset = end + (length & 1);
    }
    if (offset !== bytes.length || images !== 1) invalid();
    return 'webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    let scan = false;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) invalid();
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9) {
        if (!scan || offset !== bytes.length) invalid();
        return 'jpg';
      }
      if (marker === undefined || marker === 0 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) invalid();
      if (offset + 2 > bytes.length) invalid();
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) invalid();
      // MPO uses an APP2 MPF directory even when a decoder reports one JPEG page.
      if (marker === 0xe2 && length >= 6 && bytes.toString('ascii', offset + 2, offset + 6) === 'MPF\0') invalid();
      offset += length;
      if (marker === 0xda) {
        scan = true;
        // A tolerant decoder can synthesize pixels for an empty scan. Require real
        // entropy data in each scan, including between restart markers.
        let payload = false;
        while (offset < bytes.length) {
          if (bytes[offset] !== 0xff) { payload = true; offset++; continue; }
          let next = offset + 1;
          while (bytes[next] === 0xff) next++;
          if (bytes[next] === 0) { payload = true; offset = next + 1; continue; }
          if (bytes[next] >= 0xd0 && bytes[next] <= 0xd7) {
            if (!payload) invalid();
            payload = false;
            offset = next + 1;
            continue;
          }
          break;
        }
        if (!payload) invalid();
      }
    }
  }
  invalid();
}

async function inspectImageBytes(bytes) {
  try {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_BYTES) invalid();
    // Own a bounded snapshot so callers cannot change the input during async decode.
    const input = Buffer.from(bytes);
    const format = sniff(input);
    const sharp = require('sharp');
    const decoder = sharp(input, { failOn: 'warning', limitInputPixels: MAX_PIXELS, sequentialRead: true });
    const metadata = await decoder.metadata();
    const { width, height } = metadata;
    if (metadata.format !== (format === 'jpg' ? 'jpeg' : format) ||
        !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width > 8192 || height > 8192 || width * height > MAX_PIXELS ||
        (metadata.pages !== undefined && metadata.pages !== 1) ||
        (metadata.orientation !== undefined && metadata.orientation !== 1)) invalid();
    // Decode every pixel, at most 64 MB of RGBA output, without global sharp settings.
    const { data, info } = await decoder.timeout({ seconds: 5 }).toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
    if (info.width !== width || info.height !== height || info.channels !== 4 || data.length !== width * height * 4) invalid();
    let hasTransparency = false;
    let visible = false;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 255) hasTransparency = true;
      if (data[i] !== 0) visible = true;
    }
    if (!visible) invalid();
    return { format, width, height, hasAlpha: metadata.hasAlpha === true, hasTransparency };
  } catch (_) {
    // Native errors may contain input details; expose one stable, sanitized error.
    throw new Error('Image inspection failed');
  }
}

module.exports = { inspectImageBytes };
