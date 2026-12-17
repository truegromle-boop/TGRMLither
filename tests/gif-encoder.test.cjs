const assert = require("node:assert/strict");
const Encoder = require("../gif-encoder.js");

function parseGif(bytes) {
  assert.equal(Buffer.from(bytes.slice(0, 6)).toString("ascii"), "GIF89a", "GIF header");
  const u16 = offset => bytes[offset] | (bytes[offset + 1] << 8);
  const info = { width: u16(6), height: u16(8), loop: false, frames: [], hasGlobalTable: false };
  let pos = 13;
  const packed = bytes[10];
  if (packed & 0x80) {
    info.hasGlobalTable = true;
    pos += 3 * (1 << ((packed & 7) + 1));
  }
  const skipSubBlocks = () => {
    const blocks = [];
    while (pos < bytes.length) {
      const length = bytes[pos++];
      if (!length) break;
      blocks.push(bytes.slice(pos, pos + length));
      pos += length;
    }
    return blocks;
  };
  let pendingGce = null;
  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3B) { info.trailer = true; break; }
    if (marker === 0x21) {
      const label = bytes[pos++];
      if (label === 0xF9) {
        const size = bytes[pos++];
        assert.equal(size, 4, "graphic control extension size");
        const gcePacked = bytes[pos++];
        const delayCs = u16(pos); pos += 2;
        const transparentIndex = bytes[pos++];
        assert.equal(bytes[pos++], 0, "graphic control terminator");
        pendingGce = { disposal: (gcePacked >> 2) & 7, transparency: !!(gcePacked & 1), delayCs, transparentIndex };
      } else if (label === 0xFF) {
        const size = bytes[pos++], app = Buffer.from(bytes.slice(pos, pos + size)).toString("ascii"); pos += size;
        const blocks = skipSubBlocks();
        if (app === "NETSCAPE2.0") info.loop = blocks.length > 0 && blocks[0][0] === 1 && blocks[0][1] === 0 && blocks[0][2] === 0;
      } else skipSubBlocks();
      continue;
    }
    if (marker === 0x2C) {
      const left = u16(pos), top = u16(pos + 2), width = u16(pos + 4), height = u16(pos + 6);
      pos += 8;
      const imagePacked = bytes[pos++];
      const hasLocalTable = !!(imagePacked & 0x80);
      let tableSize = 0;
      if (hasLocalTable) {
        tableSize = 1 << ((imagePacked & 7) + 1);
        pos += tableSize * 3;
      }
      const minCodeSize = bytes[pos++];
      const blocks = skipSubBlocks();
      info.frames.push({ left, top, width, height, hasLocalTable, tableSize, minCodeSize, gce: pendingGce, dataLength: blocks.reduce((sum, block) => sum + block.length, 0) });
      pendingGce = null;
      continue;
    }
    throw new Error("Unexpected GIF marker 0x" + marker.toString(16) + " at " + (pos - 1));
  }
  assert.equal(info.trailer, true, "GIF trailer 0x3B");
  assert.equal(pos, bytes.length, "GIF parser should consume all bytes");
  return info;
}

function makeFrame(width, height, painter) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a = 255] = painter(x, y);
    const offset = (y * width + x) * 4;
    data[offset] = r; data[offset + 1] = g; data[offset + 2] = b; data[offset + 3] = a;
  }
  return data;
}

// 1. Exact-palette animation: two frames, per-frame delays, loop and local colour tables.
const first = makeFrame(32, 24, x => x < 16 ? [250, 100, 20, 255] : [20, 40, 200, 255]);
const second = makeFrame(32, 24, (x, y) => y < 12 ? [16, 22, 15, 255] : [217, 239, 173, 255]);
const animated = Encoder.encode([{ data: first, delayMs: 100 }, { data: second, delayMs: 200 }], { width: 32, height: 24 });
const parsed = parseGif(animated);
assert.equal(parsed.width, 32); assert.equal(parsed.height, 24);
assert.equal(parsed.hasGlobalTable, false, "local colour tables keep frames independent");
assert.equal(parsed.loop, true, "looping GIF should contain the NETSCAPE2.0 infinite-loop extension");
assert.equal(parsed.frames.length, 2);
assert.deepEqual(parsed.frames.map(frame => frame.gce.delayCs), [10, 20]);
assert.deepEqual(parsed.frames.map(frame => frame.gce.transparency), [false, false]);
assert.equal(parsed.frames[0].tableSize, 2, "two-colour frame uses the smallest local palette table");
assert.equal(parsed.frames[0].minCodeSize, 2, "GIF LZW minimum code size is never below 2");
assert.ok(parsed.frames.every(frame => frame.dataLength > 0));

// 2. Non-looping GIF omits the NETSCAPE extension.
const once = Encoder.encode([first, second], { width: 32, height: 24, loop: false, delayMs: 50 });
const parsedOnce = parseGif(once);
assert.equal(parsedOnce.loop, false);
assert.deepEqual(parsedOnce.frames.map(frame => frame.gce.delayCs), [5, 5]);

// 3. Binary transparency reserves a palette index and sets the GCE flag.
const transparent = makeFrame(16, 16, (x, y) => x < 4 ? [0, 0, 0, 0] : y < 5 ? [255, 0, 0, 128] : y < 10 ? [0, 255, 0, 200] : [0, 0, 255, 127]);
const transparentGif = parseGif(Encoder.encode([transparent], { width: 16, height: 16 }));
assert.equal(transparentGif.frames[0].gce.transparency, true, "alpha < 128 must set the transparency flag");
assert.equal(transparentGif.frames[0].gce.disposal, 2, "transparent frames restore the canvas before the next frame");
assert.ok(transparentGif.frames[0].tableSize >= 4, "opaque colours plus one transparent index fit the palette");

// 4. Rich frames use bounded median-cut palettes and still produce valid LZW blocks.
const rich = makeFrame(200, 120, (x, y) => [Math.round(x / 199 * 255), Math.round(y / 119 * 255), Math.round((x + y) / 319 * 255)]);
const richGif = parseGif(Encoder.encode([rich, rich], { width: 200, height: 120, maxColors: 16, delayMs: 80 }));
assert.equal(richGif.frames.length, 2);
assert.ok(richGif.frames[0].tableSize <= 16, "median-cut palette respects maxColors");
assert.equal(richGif.frames[0].gce.transparency, false);
assert.deepEqual(richGif.frames.map(frame => frame.gce.delayCs), [8, 8]);

// 5. Large frames fill and reset the 12-bit LZW dictionary without corrupting the stream.
const large = makeFrame(960, 620, (x, y) => [(x * 7 + y * 3) & 255, (x * 5 + y * 11) & 255, (x * 13 + y * 17) & 255]);
const largeGif = Encoder.encode([large, makeFrame(960, 620, (x, y) => [x & 255, y & 255, 120])], { width: 960, height: 620, maxColors: 64, delayMs: 40 });
const parsedLarge = parseGif(largeGif);
assert.equal(parsedLarge.frames.length, 2);
assert.ok(largeGif.length > 10000, "large noisy frames should produce a non-trivial GIF stream");
assert.ok(parsedLarge.frames.every(frame => frame.tableSize <= 64));

// 6. Streaming API, validation and bounded output.
const writer = Encoder.create({ width: 8, height: 8, delayMs: 40 });
writer.addFrame(makeFrame(8, 8, () => [1, 2, 3, 255]));
writer.addFrame({ data: makeFrame(8, 8, () => [200, 100, 50, 255]) }, { delayMs: 90 });
const streamed = writer.finish();
assert.strictEqual(writer.finish(), streamed, "finish should be idempotent");
assert.equal(parseGif(streamed).frames.length, 2);
assert.throws(() => writer.addFrame(makeFrame(8, 8, () => [0, 0, 0, 255])), /GIF уже завершён/);
assert.throws(() => Encoder.encode([], { width: 8, height: 8 }), /хотя бы один кадр/);
assert.throws(() => Encoder.create({ width: 0, height: 8 }), /Некорректный размер/);
assert.throws(() => Encoder.encode([new Uint8Array(10)], { width: 8, height: 8 }), /меньше ожидаемого/);
const limited = Encoder.create({ width: 100, height: 100, maxBytes: 1200 });
assert.throws(() => {
  limited.addFrame(makeFrame(100, 100, (x, y) => [(x * 3) & 255, (y * 5) & 255, (x + y) & 255]));
}, /превысил допустимый размер/);

console.log("GIF encoder tests passed: structure, delays, loop flags, transparency, exact and median-cut palettes, LZW resets, streaming and limits.");
