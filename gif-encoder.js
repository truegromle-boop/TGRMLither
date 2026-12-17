/* TGRMLither GIF89a encoder — dependency-free streaming animated GIF writer.
 * Works in browsers (window.TGRMGifEncoder) and Node.js (module.exports).
 * Each frame gets its own local palette. Frames with at most 256 colours are stored
 * losslessly with an exact palette; richer frames are quantised with median cut.
 */
(function attachGifEncoder(root) {
  "use strict";
  const VERSION = 1;
  const MAX_CODES = 4096;

  const clampByte = value => value < 0 ? 0 : value > 255 ? 255 : value | 0;

  function normalizeRgba(input, pixelCount) {
    let data = input;
    if (data && !ArrayBuffer.isView(data) && data.data) data = data.data;
    if (!ArrayBuffer.isView(data)) throw new Error("Кадр GIF должен содержать RGBA-массив");
    if (data.length < pixelCount * 4) throw new Error("Размер кадра GIF меньше ожидаемого");
    return data instanceof Uint8ClampedArray || data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset || 0, pixelCount * 4);
  }

  function tableBitsFor(paletteSize) {
    let bits = 1;
    while ((1 << bits) < paletteSize) bits++;
    if (bits > 8) throw new Error("Палитра GIF не может превышать 256 цветов");
    return bits;
  }

  /** Fast exact-palette quantisation for frames with <= capacity opaque colours.
   * Returns null when the frame has too many unique colours for exact mode.
   */
  function tryExactPalette(data, pixelCount, capacity, transparent) {
    const colors = new Map();
    let overflow = false;
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      if (transparent && data[offset + 3] < 128) continue;
      const key = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
      if (colors.has(key)) continue;
      if (colors.size >= capacity) { overflow = true; break; }
      colors.set(key, colors.size);
    }
    if (overflow) return null;
    const palette = [];
    const lookup = new Map();
    for (const [key] of colors) {
      lookup.set(key, palette.length);
      palette.push([(key >> 16) & 255, (key >> 8) & 255, key & 255]);
    }
    if (!palette.length) palette.push([0, 0, 0]);
    let transparentIndex = -1;
    if (transparent) {
      if (palette.length >= 256) return null;
      transparentIndex = palette.length;
      palette.push([0, 0, 0]);
    }
    const indices = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      if (transparent && data[offset + 3] < 128) { indices[i] = transparentIndex; continue; }
      const key = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
      indices[i] = lookup.get(key);
    }
    return { palette, indices, transparentIndex };
  }

  /** Median-cut palette on a 5-bit RGB histogram. Memory stays bounded at 32768 bins grace
   * to any frame size, and mapping is O(1) per pixel through binToIndex.
   */
  function quantizeMedianCut(data, pixelCount, capacity, transparent, shared) {
    const { histogram, sumR, sumG, sumB, usedBins, binToIndex } = shared;
    histogram.fill(0); sumR.fill(0); sumG.fill(0); sumB.fill(0);
    const bins = [];
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      if (transparent && data[offset + 3] < 128) continue;
      const r = data[offset], g = data[offset + 1], b = data[offset + 2];
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      if (histogram[bin] === 0) bins.push(bin);
      histogram[bin]++;
      sumR[bin] += r; sumG[bin] += g; sumB[bin] += b;
    }
    if (!bins.length) bins.push(0);
    const makeBox = list => {
      let count = 0, rSum = 0, gSum = 0, bSum = 0, minR = 31, maxR = 0, minG = 31, maxG = 0, minB = 31, maxB = 0;
      for (const bin of list) {
        const c = histogram[bin]; count += c;
        rSum += sumR[bin]; gSum += sumG[bin]; bSum += sumB[bin];
        const r = bin >> 10, g = (bin >> 5) & 31, b = bin & 31;
        if (r < minR) minR = r; if (r > maxR) maxR = r;
        if (g < minG) minG = g; if (g > maxG) maxG = g;
        if (b < minB) minB = b; if (b > maxB) maxB = b;
      }
      return { list, count, rSum, gSum, bSum, minR, maxR, minG, maxG, minB, maxB, range: Math.max(maxR - minR, maxG - minG, maxB - minB) };
    };
    let boxes = [makeBox(bins)];
    while (boxes.length < capacity) {
      let target = -1, bestScore = -1;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.list.length < 2 || box.range === 0) continue;
        const score = box.range * Math.sqrt(box.count);
        if (score > bestScore) { bestScore = score; target = i; }
      }
      if (target < 0) break;
      const box = boxes[target];
      const channel = box.maxR - box.minR >= box.maxG - box.minG && box.maxR - box.minR >= box.maxB - box.minB ? 0 : box.maxG - box.minG >= box.maxB - box.minB ? 1 : 2;
      const shift = channel === 0 ? 10 : channel === 1 ? 5 : 0;
      box.list.sort((a, b) => ((a >> shift) & 31) - ((b >> shift) & 31));
      const half = box.count / 2;
      let running = 0, cut = 1;
      for (let i = 0; i < box.list.length - 1; i++) {
        running += histogram[box.list[i]];
        cut = i + 1;
        if (running >= half) break;
      }
      cut = Math.max(1, Math.min(box.list.length - 1, cut));
      boxes.splice(target, 1, makeBox(box.list.slice(0, cut)), makeBox(box.list.slice(cut)));
    }
    const palette = [], indices = new Uint8Array(pixelCount);
    usedBins.length = 0;
    boxes.forEach((box, boxIndex) => {
      palette.push([Math.round(box.rSum / box.count), Math.round(box.gSum / box.count), Math.round(box.bSum / box.count)]);
      for (const bin of box.list) { usedBins.push(bin); binToIndex[bin] = boxIndex; }
    });
    let transparentIndex = -1;
    if (transparent) {
      if (palette.length >= 256) {
        // Free one entry for the transparency index by merging the least populous box.
        const merged = palette.pop();
        const removed = usedBins.splice(usedBins.length - 1, 1)[0];
        binToIndex[removed] = Math.max(0, palette.length - 1);
        if (!palette.length) palette.push(merged);
      }
      transparentIndex = palette.length;
      palette.push([0, 0, 0]);
    }
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      if (transparent && data[offset + 3] < 128) { indices[i] = transparentIndex; continue; }
      const bin = ((data[offset] >> 3) << 10) | ((data[offset + 1] >> 3) << 5) | (data[offset + 2] >> 3);
      indices[i] = binToIndex[bin];
    }
    for (const bin of usedBins) binToIndex[bin] = -1;
    return { palette, indices, transparentIndex };
  }

  /** GIF LZW compression using LSB-first code packing and 255-byte sub-blocks. */
  function lzwCompress(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize, endCode = clearCode + 1;
    let codeSize = minCodeSize + 1, nextCode = endCode + 1, dictionary = new Map();
    let bitBuffer = 0, bitCount = 0;
    const bytes = [];
    const emit = code => {
      bitBuffer |= code << bitCount; bitCount += codeSize;
      while (bitCount >= 8) { bytes.push(bitBuffer & 255); bitBuffer >>>= 8; bitCount -= 8; }
    };
    emit(clearCode);
    if (indices.length) {
      let prefix = indices[0];
      for (let i = 1; i < indices.length; i++) {
        const next = indices[i], key = (prefix << 8) | next;
        const existing = dictionary.get(key);
        if (existing !== undefined) { prefix = existing; continue; }
        // The code width grows after emitting the current prefix and before storing the new
        // dictionary entry, matching the decoder's one-entry-behind dictionary state.
        emit(prefix);
        if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
        if (nextCode < MAX_CODES) {
          dictionary.set(key, nextCode++);
        } else {
          emit(clearCode);
          dictionary = new Map();
          codeSize = minCodeSize + 1; nextCode = endCode + 1;
        }
        prefix = next;
      }
      emit(prefix);
    }
    emit(endCode);
    if (bitCount > 0) bytes.push(bitBuffer & 255);
    const blocks = [];
    for (let offset = 0; offset < bytes.length; offset += 255) {
      const length = Math.min(255, bytes.length - offset);
      blocks.push(length, ...bytes.slice(offset, offset + length));
    }
    blocks.push(0);
    return { minCodeSize, blocks };
  }

  function u16(value) { return [value & 255, (value >> 8) & 255]; }

  class GifWriter {
    constructor(options = {}) {
      const width = Number(options.width), height = Number(options.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 65535 || height > 65535) throw new Error("Некорректный размер GIF (1–65535 px)");
      this.width = width; this.height = height;
      this.loop = options.loop !== false;
      const requestedDelay = Number(options.delayMs ?? 100);
      this.defaultDelayMs = Number.isFinite(requestedDelay) ? Math.max(0, requestedDelay) : 100;
      this.maxColors = Math.max(3, Math.min(256, Math.round(Number(options.maxColors) || 256)));
      this.maxBytes = Math.max(1024, Number(options.maxBytes) || 128 * 1024 * 1024);
      this.transparent = options.transparent !== false;
      this.onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
      this.chunks = [];
      this.bytesWritten = 0;
      this.frameCount = 0;
      this.finished = false;
      this.shared = {
        histogram: new Int32Array(32768), sumR: new Float64Array(32768), sumG: new Float64Array(32768), sumB: new Float64Array(32768),
        usedBins: [], binToIndex: new Int16Array(32768).fill(-1)
      };
      this._write([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...u16(width), ...u16(height), 0x70, 0, 0]);
      if (this.loop) this._write([0x21, 0xFF, 0x0B, 0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2E, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00]);
    }
    _write(bytes) {
      this.bytesWritten += bytes.length;
      if (this.bytesWritten > this.maxBytes) throw new Error("GIF превысил допустимый размер данных");
      this.chunks.push(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
    }
    addFrame(input, frameOptions = {}) {
      if (this.finished) throw new Error("GIF уже завершён");
      const pixelCount = this.width * this.height;
      const data = normalizeRgba(input, pixelCount);
      const delayMs = Math.max(0, Number(frameOptions.delayMs ?? this.defaultDelayMs) || 0);
      const delayCs = Math.max(2, Math.min(65535, Math.round(delayMs / 10)));
      // Detect binary transparency only when requested; transparent frames reserve one palette slot.
      let hasTransparency = false;
      if (this.transparent) {
        for (let i = 3; i < data.length; i += 4) if (data[i] < 128) { hasTransparency = true; break; }
      }
      const capacity = hasTransparency ? Math.min(this.maxColors - 1, 255) : this.maxColors;
      const quantized = tryExactPalette(data, pixelCount, capacity, hasTransparency) ||
        quantizeMedianCut(data, pixelCount, capacity, hasTransparency, this.shared);
      const { palette, indices, transparentIndex } = quantized;
      const colorBits = tableBitsFor(palette.length), tableSize = 1 << colorBits;
      const lzw = lzwCompress(indices, Math.max(2, colorBits));
      const disposal = hasTransparency ? 2 : 1;
      const packed = (disposal << 2) | (hasTransparency ? 1 : 0);
      this._write([0x21, 0xF9, 0x04, packed, ...u16(delayCs), transparentIndex >= 0 ? transparentIndex : 0, 0x00]);
      this._write([0x2C, 0, 0, 0, 0, ...u16(this.width), ...u16(this.height), 0x80 | (colorBits - 1)]);
      const table = new Uint8Array(tableSize * 3);
      for (let i = 0; i < palette.length; i++) { table[i * 3] = palette[i][0]; table[i * 3 + 1] = palette[i][1]; table[i * 3 + 2] = palette[i][2]; }
      this._write(table);
      this._write([lzw.minCodeSize, ...lzw.blocks]);
      this.frameCount++;
      if (this.onProgress) this.onProgress({ frames: this.frameCount, bytes: this.bytesWritten });
    }
    finish() {
      if (this.finished) return this._concat();
      this._write([0x3B]);
      this.finished = true;
      return this._concat();
    }
    _concat() {
      if (!this._result) {
        const result = new Uint8Array(this.bytesWritten); let offset = 0;
        for (const chunk of this.chunks) { result.set(chunk, offset); offset += chunk.length; }
        this._result = result;
        this.chunks = [];
      }
      return this._result;
    }
  }

  function create(options) { return new GifWriter(options); }

  function encode(framesInput, options = {}) {
    const frames = Array.from(framesInput || []);
    if (!frames.length) throw new Error("Для GIF нужен хотя бы один кадр");
    const writer = create(options);
    for (const frame of frames) {
      if (frame && !ArrayBuffer.isView(frame) && frame.data) writer.addFrame(frame, { delayMs: frame.delayMs ?? options.delayMs });
      else writer.addFrame(frame, { delayMs: options.delayMs });
    }
    return writer.finish();
  }

  const api = Object.freeze({ version: VERSION, create, encode });
  root.TGRMGifEncoder = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
