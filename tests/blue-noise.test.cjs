const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8").replace(/\r\n/g, "\n");
const main = read("index.html");
const worker = read("processing-worker.js");

function blueNoiseBlock(source, file) {
  const start = source.indexOf("let blueNoise64Table=null;");
  assert.ok(start >= 0, file + " should define the 64×64 blue-noise table");
  const fnStart = source.indexOf("function getBlueNoise64", start);
  const fnEnd = source.indexOf("\nfunction ", fnStart);
  // Include only the table declaration and the lookup function (up to the next top-level function).
  return source.slice(start, fnEnd < 0 ? undefined : fnEnd).trim();
}

const mainBlock = blueNoiseBlock(main, "index.html");
const workerBlock = blueNoiseBlock(worker, "processing-worker.js");
assert.equal(mainBlock, workerBlock, "64×64 blue-noise table and lookup must match between index.html and processing-worker.js");

const payload = mainBlock.match(/atob\("([A-Za-z0-9+/=]+)"\)/);
assert.ok(payload, "blue-noise block should embed a base64 table");
const table = Buffer.from(payload[1], "base64");
assert.equal(table.length, 64 * 64, "blue-noise tile should contain 64×64 ranks");

// Every 8-bit threshold 0..255 appears exactly 16 times: the tile is a uniform permutation of 4096 ranks.
const histogram = new Uint32Array(256);
for (const value of table) histogram[value]++;
assert.ok(histogram.every(count => count === 16), "every threshold value should occur exactly 16 times in the 64×64 tile");

// Void-and-Cluster blue noise suppresses low spatial frequencies while keeping energy at high frequencies.
const N = 64;
const thresholded = Float64Array.from(table, value => (value < 128 ? 1 : -1));
function magnitude(fx, fy) {
  let re = 0, im = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const angle = -2 * Math.PI * (fx * x + fy * y) / N;
      const value = thresholded[y * N + x];
      re += value * Math.cos(angle);
      im += value * Math.sin(angle);
    }
  }
  return Math.hypot(re, im) / N;
}
function averageMagnitude(filter, stride) {
  let total = 0, count = 0;
  for (let fy = -31; fy <= 31; fy += stride) {
    for (let fx = -31; fx <= 31; fx += stride) {
      const radius = Math.hypot(fx, fy);
      if (!radius || !filter(radius)) continue;
      total += magnitude(fx, fy);
      count++;
    }
  }
  return total / Math.max(1, count);
}
const lowPower = averageMagnitude(radius => radius < 8, 1);
const highPower = averageMagnitude(radius => radius > 20, 3);
assert.ok(lowPower < highPower * 0.35, `blue noise should suppress low frequencies (low=${lowPower.toFixed(3)}, high=${highPower.toFixed(3)})`);
assert.ok(highPower > 0.2, "blue-noise high-frequency energy should remain present");

// The runtime lookup wraps toroidally, covers the whole tile and returns thresholds inside (0, 1).
const sandbox = { atob: value => Buffer.from(value, "base64").toString("latin1") };
vm.createContext(sandbox);
vm.runInContext(mainBlock + "\nthis.lookup = getBlueNoise64;", sandbox);
assert.ok(sandbox.lookup(0, 0) > 0 && sandbox.lookup(0, 0) < 1, "lookup should return a normalized threshold");
assert.equal(sandbox.lookup(0, 0), sandbox.lookup(64, 64), "lookup should wrap every 64 pixels on X and Y");
assert.equal(sandbox.lookup(-1, -1), sandbox.lookup(63, 63), "lookup should support negative coordinates");
const seen = new Set();
for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) seen.add(Math.floor(sandbox.lookup(x, y) * 256));
assert.equal(seen.size, 256, "lookup should expose all 256 distinct thresholds across the tile");

assert.ok(main.includes('value="blueNoise64"'), "Blue Noise 64×64 should be registered in the algorithm picker");
assert.ok(worker.includes('alg==="blueNoise64"?getBlueNoise64(x,y)'), "worker raster should use the 64×64 blue-noise lookup");

console.log("Blue noise 64×64 tests passed: Void-and-Cluster spectrum, uniform 256-level ranks, toroidal lookup and worker parity.");
