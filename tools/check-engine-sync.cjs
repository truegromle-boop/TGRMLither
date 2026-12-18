#!/usr/bin/env node
/* Guards against renderer drift between the main thread (index.html) and processing-worker.js. */
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const normalize = text => text.replace(/\r\n/g, "\n");
const main = normalize(fs.readFileSync(path.join(root, "index.html"), "utf8"));
const worker = normalize(fs.readFileSync(path.join(root, "processing-worker.js"), "utf8"));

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
  if (!a || !b) failures.push(`${name}: функция отсутствует в ${!a ? "index.html" : "processing-worker.js"}`);
  else if (a !== b) failures.push(`${name}: реализации в index.html и processing-worker.js различаются`);
}

function orderedBranch(source) {
  const start = source.indexOf('else if(["bayer2"');
  const end = source.indexOf("im.data.set(d);let low=", start);
  return start < 0 || end < 0 ? null : source.slice(start, end).trim();
}
const mainOrdered = orderedBranch(main), workerOrdered = orderedBranch(worker);
if (!mainOrdered || !workerOrdered) failures.push("ordered-ветка не найдена в одном из файлов");
else if (mainOrdered !== workerOrdered) failures.push("ordered-ветка (Bayer/Blue Noise/Clustered/Beehive) различается между index.html и processing-worker.js");

if (failures.length) {
  console.error("Renderer sync check failed:\n- " + failures.join("\n- "));
  console.error("Обновите оба файла одинаково: index.html и processing-worker.js.");
  process.exit(1);
}
console.log(`Renderer sync OK: ${sharedFunctions.length} shared functions + ordered branch match between index.html and processing-worker.js.`);
