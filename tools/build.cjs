#!/usr/bin/env node
/* Builds index.html and processing-worker.js from src/. Pure Node, no external dependencies. */
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const replaceMarker = (text, marker, content, file) => {
  if (!text.includes(marker)) throw new Error(`Marker ${marker} not found in ${file}`);
  return text.replace(marker, () => content.trimEnd());
};

const styleFiles = ["base.css", "xp-shell.css", "action-priority.css", "animation-studio.css"];
const sharedEngine = read("src/engine/shared.js");
const storageModule = read("src/app/storage.js");

function buildAppScript() {
  const app = read("src/app/app.js");
  if (!app.includes("/*__STORAGE_MODULE__*/")) throw new Error("src/app/app.js is missing /*__STORAGE_MODULE__*/");
  if (!app.includes("/*__ENGINE_SHARED__*/")) throw new Error("src/app/app.js is missing /*__ENGINE_SHARED__*/");
  return app
    .replace("/*__STORAGE_MODULE__*/", () => storageModule.trimEnd())
    .replace("/*__ENGINE_SHARED__*/", () => sharedEngine.trimEnd());
}

function buildIndex() {
  let html = read("src/app/index.template.html");
  styleFiles.forEach((file, index) => {
    html = replaceMarker(html, `/*__STYLE_${index + 1}__*/`, read("src/app/styles/" + file), "src/app/index.template.html");
  });
  html = replaceMarker(html, "/*__APP_SCRIPT__*/", buildAppScript(), "src/app/index.template.html");
  return html;
}

function buildWorker() {
  const worker = read("src/worker/worker.js");
  return replaceMarker(worker, "/*__ENGINE_SHARED__*/", sharedEngine, "src/worker/worker.js");
}

function outputs() {
  return {
    "index.html": buildIndex(),
    "processing-worker.js": buildWorker()
  };
}

const check = process.argv.includes("--check");
const built = outputs();
if (check) {
  const stale = [];
  for (const [rel, content] of Object.entries(built)) {
    const file = path.join(root, rel);
    const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : "";
    if (existing !== content) stale.push(rel);
  }
  if (stale.length) {
    console.error("Build output is stale: " + stale.join(", ") + ". Run `node tools/build.cjs` and commit the result.");
    process.exit(1);
  }
  console.log("Build check OK: index.html and processing-worker.js match src/.");
} else {
  for (const [rel, content] of Object.entries(built)) fs.writeFileSync(path.join(root, rel), content);
  console.log(`Built index.html (${built["index.html"].length} chars) and processing-worker.js (${built["processing-worker.js"].length} chars) from src/.`);
}
