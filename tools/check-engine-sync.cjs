#!/usr/bin/env node
/* Guards against renderer drift between main (index.html), worker (processing-worker.js) and src/engine/shared.js. */
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const normalize = text => text.replace(/\r\n/g, "\n");
const main = normalize(fs.readFileSync(path.join(root, "index.html"), "utf8"));
const worker = normalize(fs.readFileSync(path.join(root, "processing-worker.js"), "utf8"));
const sharedSource = normalize(fs.readFileSync(path.join(root, "src", "engine", "shared.js"), "utf8"));
const appSource = normalize(fs.readFileSync(path.join(root, "src", "app", "app.js"), "utf8"));
const workerSource = normalize(fs.readFileSync(path.join(root, "src", "worker", "worker.js"), "utf8"));

function functionBlock(source, name) {
  const start = source.indexOf("function " + name + "(");
  if (start < 0) return null;
  const end = source.indexOf("\nfunction ", start + 10);
  return source.slice(start, end < 0 ? undefined : end).trim();
}

const sharedFunctions = [
  "srgbToLinear255", "linear255ToSrgb", "rgbToOklab", "nearestIndex", "nearest",
  "diffusionDither", "riemersmaDither", "yliluomaDither",
  "getBayer", "getBlueNoise", "getBlueNoise64", "getBeehive", "downsample",
  "applyEffects", "applyEffectsBounded", "applyEffectLayer", "drawShapeGlyph",
  "applySpecial", "applyGlitch", "raster", "rasterBase", "finishRasterPipeline", "rasterBaseSignature", "rasterPipeline", "makeAscii"
];
const failures = [];
for (const name of sharedFunctions) {
  const a = functionBlock(main, name), b = functionBlock(worker, name);
  if (!a || !b) failures.push(`${name}: missing in ${!a ? "index.html" : "processing-worker.js"}`);
  else if (a !== b) failures.push(`${name}: differs between index.html and processing-worker.js`);
  if (!functionBlock(sharedSource, name)) failures.push(`${name}: missing in src/engine/shared.js`);
  if (functionBlock(appSource, name)) failures.push(`${name}: duplicated in src/app/app.js; keep shared engine functions in src/engine/shared.js`);
  if (functionBlock(workerSource, name)) failures.push(`${name}: duplicated in src/worker/worker.js; keep shared engine functions in src/engine/shared.js`);
}

function orderedBranch(source) {
  const start = source.indexOf('else if(["bayer2"');
  const end = source.indexOf("im.data.set(d);let low=", start);
  return start < 0 || end < 0 ? null : source.slice(start, end).trim();
}
const mainOrdered = orderedBranch(main), workerOrdered = orderedBranch(worker), sourceOrdered = orderedBranch(sharedSource);
if (!mainOrdered || !workerOrdered) failures.push("ordered branch is missing in index.html or processing-worker.js");
else if (mainOrdered !== workerOrdered) failures.push("ordered branch (Bayer/Blue Noise/Clustered/Beehive) differs between index.html and processing-worker.js");
if (!sourceOrdered) failures.push("ordered branch is missing in src/engine/shared.js");
else if (sourceOrdered !== mainOrdered) failures.push("ordered branch differs between src/engine/shared.js and built index.html");

if (failures.length) {
  console.error("Renderer sync check failed:\n- " + failures.join("\n- "));
  console.error("Keep shared renderer code in src/engine/shared.js and rebuild with `node tools/build.cjs`.");
  process.exit(1);
}
console.log(`Renderer sync OK: ${sharedFunctions.length} shared functions + ordered branch match between src/engine/shared.js, index.html and processing-worker.js.`);
