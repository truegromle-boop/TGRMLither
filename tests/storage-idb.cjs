const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const DB_NAME = "tgrmlither-storage-v1", STORE_NAME = "entries";

async function readMirror(page) {
  return page.evaluate(async ({ dbName, storeName }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const entries = await new Promise(resolve => {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
    });
    db.close();
    return entries.map(entry => ({ key: entry.key, raw: entry.raw, bytes: entry.bytes }));
  }, { dbName: DB_NAME, storeName: STORE_NAME });
}

async function waitForOutput(page) {
  await page.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmStorageStatus === "function", null, { timeout: 20000 });
}

(async () => {
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const allErrors = [];
  const track = (page, label) => page.on("pageerror", error => allErrors.push(`${label}: ${error.stack || error.message}`));
  try {
    // Main profile: mirror writes, recover missing and corrupted localStorage, storage UI, persist request and manual restore.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    track(page, "idb-main");
    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await waitForOutput(page);
    let status = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      status = await page.evaluate(() => window.__tgrmStorageStatus());
      if (status.idbAvailable && status.entries >= 1) break;
      await page.waitForTimeout(100);
    }
    assert.ok(status.idbAvailable && status.entries >= 1, "fresh profile should seed existing local user data into the IndexedDB mirror");
    assert.equal(typeof status.persisted, "boolean", "storage snapshot should expose persisted state");

    await page.locator("#algorithm").selectOption("floyd");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.algorithm === "floyd");
    let mirror = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      mirror = await readMirror(page);
      const workspace = mirror.find(entry => entry.key === "tgrmlithering-workspaces");
      if (workspace && workspace.raw.includes('"algorithm":"floyd"')) break;
      await page.waitForTimeout(100);
    }
    const mirroredWorkspace = mirror.find(entry => entry.key === "tgrmlithering-workspaces");
    assert.ok(mirroredWorkspace, "workspace should be mirrored to IndexedDB");
    assert.equal(mirroredWorkspace.raw, await page.evaluate(() => localStorage.getItem("tgrmlithering-workspaces")), "IndexedDB mirror should match the successful localStorage write");

    // Missing key recovery.
    await page.evaluate(() => localStorage.removeItem("tgrmlithering-workspaces"));
    await page.reload({ waitUntil: "load" });
    await waitForOutput(page);
    assert.equal(await page.locator("#algorithm").inputValue(), "floyd", "missing localStorage workspace should be restored from IndexedDB before boot reads it");
    assert.ok((await page.evaluate(() => localStorage.getItem("tgrmlithering-workspaces"))).includes('"algorithm":"floyd"'));

    // Corrupted JSON recovery (without a local backup envelope, so the IndexedDB mirror is the only safe copy).
    await page.evaluate(() => { localStorage.removeItem("tgrmlither-backup-v1:tgrmlithering-workspaces"); localStorage.setItem("tgrmlithering-workspaces", "{broken-json"); });
    await page.reload({ waitUntil: "load" });
    await waitForOutput(page);
    assert.equal(await page.locator("#algorithm").inputValue(), "floyd", "corrupted localStorage workspace should be restored from IndexedDB");
    const restoredRaw = await page.evaluate(() => localStorage.getItem("tgrmlithering-workspaces"));
    assert.doesNotThrow(() => JSON.parse(restoredRaw), "restored workspace should be valid JSON");
    assert.ok(restoredRaw.includes('"algorithm":"floyd"'));

    // Storage manager UI and persist request.
    await page.locator("#themeMenu > summary").click();
    assert.equal(await page.locator("#storageStatus").isVisible(), true, "storage status should be visible in the theme menu");
    assert.match(await page.locator("#storageStatus").textContent(), /IndexedDB: \d+ записей/, "storage status should report mirrored entry count");
    assert.equal(await page.locator("#persistStorage").isVisible(), true, "persist button should be available");
    assert.equal(await page.locator("#restoreIndexedDB").isVisible(), true, "manual IndexedDB restore button should be available");
    await page.locator("#persistStorage").click();
    await page.waitForFunction(() => /хранилище/i.test(document.querySelector("#toast")?.textContent || ""), null, { timeout: 5000 });
    assert.match(await page.locator("#toast").textContent(), /хранилищ/i, "persist button should report the browser decision");
    status = await page.evaluate(() => window.__tgrmStorageStatus());
    assert.equal(typeof status.persisted, "boolean", "persisted status should remain readable after the request");

    // Manual restore from IndexedDB overwrites a valid but older localStorage value after confirmation.
    await page.evaluate(() => {
      const workspace = JSON.parse(localStorage.getItem("tgrmlithering-workspaces"));
      workspace.editor.algorithm = "bayer2";
      localStorage.setItem("tgrmlithering-workspaces", JSON.stringify(workspace));
    });
    page.once("dialog", dialog => dialog.accept());
    const reloaded = page.waitForEvent("load", { timeout: 10000 });
    await page.locator("#restoreIndexedDB").click();
    await reloaded;
    await waitForOutput(page);
    assert.equal(await page.locator("#algorithm").inputValue(), "floyd", "manual restore should reload with the IndexedDB snapshot");
    await context.close();

    // Fallback: without IndexedDB the app must still boot and report localStorage fallback.
    const fallbackContext = await browser.newContext({ viewport: { width: 1200, height: 760 } });
    const fallbackPage = await fallbackContext.newPage();
    track(fallbackPage, "idb-fallback");
    await fallbackPage.addInitScript(() => {
      try { Object.defineProperty(window, "indexedDB", { configurable: true, get: () => undefined }); } catch (error) {}
    });
    await fallbackPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await waitForOutput(fallbackPage);
    const fallbackStatus = await fallbackPage.evaluate(() => window.__tgrmStorageStatus());
    assert.equal(fallbackStatus.idbAvailable, false, "fallback profile should detect unavailable IndexedDB");
    await fallbackPage.locator("#themeMenu > summary").click();
    assert.match(await fallbackPage.locator("#storageStatus").textContent(), /IndexedDB недоступна · localStorage/, "storage status should explain the localStorage fallback");
    await fallbackContext.close();

    assert.deepEqual(allErrors, [], "IndexedDB storage scenarios should not create page errors");
    console.log("IndexedDB storage tests passed: mirror writes, missing/corrupt recovery, storage UI, persist request, manual restore and no-IndexedDB fallback.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
