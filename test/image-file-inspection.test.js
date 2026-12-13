'use strict';

const assert = require('node:assert/strict');
const sharp = require('sharp');
const { inspectImageBytes } = require('../sidecar/image-file-inspection');

async function rejected(bytes) {
  await assert.rejects(inspectImageBytes(bytes), error => {
    assert.equal(error.message, 'Image inspection failed');
    assert.equal(error.cause, undefined);
    return true;
  });
}

function pngChunk(type, payload) {
  const chunk = Buffer.alloc(payload.length + 12);
  chunk.writeUInt32BE(payload.length);
  chunk.write(type, 4, 'ascii');
  payload.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, chunk.length - 4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

async function main() {
  const pixels = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]);
  const source = () => sharp(pixels, { raw: { width: 2, height: 1, channels: 4 } });
  const png = await source().png().toBuffer();
  const jpg = await source().jpeg().toBuffer();
  const webp = await source().webp({ lossless: true }).toBuffer();
  for (const [format, bytes] of [['png', png], ['jpg', jpg], ['webp', webp]]) {
    const result = await inspectImageBytes(bytes);
    assert.deepEqual(result, { format, width: 2, height: 1, hasAlpha: format === 'png', hasTransparency: false });
    await rejected(bytes.subarray(0, bytes.length - 1));
    await rejected(Buffer.concat([bytes, Buffer.from([0])]));
  }
  for (const format of ['png', 'webp']) {
    for (const alpha of [0, 128, 255]) {
      const rgba = Buffer.from([255, 0, 0, alpha, 0, 255, 0, 255]);
      const encoded = await sharp(rgba, { raw: { width: 2, height: 1, channels: 4 } })[format]().toBuffer();
      const result = await inspectImageBytes(encoded);
      assert.equal(result.hasTransparency, alpha !== 255);
      if (alpha !== 255) assert.equal(result.hasAlpha, true);
    }
    const invisible = await sharp({ create: { width: 2, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })[format]().toBuffer();
    await rejected(invisible);
  }
  const rgb = await source().removeAlpha().png().toBuffer();
  assert.equal((await inspectImageBytes(rgb)).hasAlpha, false);
  await rejected(Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe2, 0, 6, 77, 80, 70, 0]), jpg.subarray(2)]));
  for (const orientation of [2, 6, 8]) {
    await rejected(await source().withMetadata({ orientation }).jpeg().toBuffer());
  }
  assert.equal((await inspectImageBytes(await source().withMetadata({ orientation: 1 }).jpeg().toBuffer())).width, 2);
  for (const value of [undefined, null, '', 'secret/file.png', new Uint8Array(png), Buffer.alloc(0), Buffer.alloc(8 * 1024 * 1024 + 1), Buffer.from('GIF89a'), Buffer.from('<svg/>'), Buffer.from('video')]) await rejected(value);
  const corrupt = Buffer.from(png);
  corrupt[corrupt.length - 5] ^= 1;
  await rejected(corrupt);
  // A CRC-valid APNG control chunk must still be rejected before native decoding.
  const animation = Buffer.alloc(8);
  animation.writeUInt32BE(1);
  await rejected(Buffer.concat([png.subarray(0, 33), pngChunk('acTL', animation), png.subarray(33)]));
  const animatedWebp = Buffer.concat([webp, Buffer.from('ANIM'), Buffer.from([6, 0, 0, 0]), Buffer.alloc(6)]);
  animatedWebp.writeUInt32LE(animatedWebp.length - 8, 4);
  await rejected(animatedWebp);
  // Keep the framing intact but destroy compressed pixels: metadata alone is insufficient.
  const brokenJpeg = Buffer.from(jpg);
  const sos = brokenJpeg.indexOf(Buffer.from([0xff, 0xda]));
  assert.ok(sos > 0);
  const entropyStart = sos + 2 + brokenJpeg.readUInt16BE(sos + 2);
  await rejected(Buffer.concat([brokenJpeg.subarray(0, entropyStart), Buffer.from([0xff, 0xd9])]));
  await rejected(Buffer.concat([brokenJpeg.subarray(0, entropyStart), Buffer.from([0xff, 0xd0, 0xff, 0xd9])]));
  const progressive = await source().jpeg({ progressive: true }).toBuffer();
  assert.equal((await inspectImageBytes(progressive)).format, 'jpg');
  const brokenPngParts = [png.subarray(0, 8)];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    brokenPngParts.push(type === 'IDAT' ? pngChunk('IDAT', Buffer.from([0])) : png.subarray(offset, offset + 12 + length));
    offset += 12 + length;
  }
  await rejected(Buffer.concat(brokenPngParts));
  for (const [width, height] of [[8193, 1], [4001, 4000]]) {
    const oversized = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
    await rejected(oversized);
  }
  const limitSide = await sharp({ create: { width: 8192, height: 1, channels: 3, background: 'white' } }).png().toBuffer();
  assert.equal((await inspectImageBytes(limitSide)).width, 8192);
  console.log('image-file-inspection: passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
