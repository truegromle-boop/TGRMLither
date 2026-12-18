const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const STORAGE_KEY = "tgrmlither-hotkeys-v1";

async function waitForApp(page) {
  await page.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmTourStatus === "function", null, { timeout: 20000 });
}

async function openHotkeysFromGuide(page) {
  await page.locator("#helpBtn").click();
  await page.locator("#helpHotkeys").click();
  await page.waitForFunction(() => !document.querySelector("#hotkeysModal").classList.contains("hidden"));
}

(async () => {
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.stack || error.message));
    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await waitForApp(page);

    // Defaults: guide list is rendered from live bindings, modal exposes all actions.
    await page.locator("#helpBtn").click();
    const helpText = await page.locator("#helpKeys").textContent();
    assert.match(helpText, /Ctrl\+O Открыть изображение/, "guide should render the default open-image shortcut");
    assert.match(helpText, /Ctrl\+Shift\+Z \/ Ctrl\+Y Повторить действие/, "redo should show both default aliases");
    await page.locator("#helpHotkeys").click();
    await page.waitForFunction(() => !document.querySelector("#hotkeysModal").classList.contains("hidden"));
    assert.equal(await page.locator("#hotkeysList .hotkey-row").count(), 13, "hotkeys modal should list all 13 rebindable actions");
    assert.equal((await page.locator('[data-hotkey-action="toggleOriginal"]').textContent()).trim(), "V");
    assert.equal((await page.locator('[data-hotkey-action="redo"]').textContent()).trim(), "Ctrl+Shift+Z / Ctrl+Y");

    // Rebind V -> B and persist.
    await page.locator('[data-hotkey-action="toggleOriginal"]').click();
    assert.equal(await page.locator(".hotkey-binding.is-capturing").count(), 1, "clicking a binding should enter capture mode");
    await page.keyboard.press("b");
    assert.equal((await page.locator('[data-hotkey-action="toggleOriginal"]').textContent()).trim(), "B", "captured key should be displayed");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /Сохранено:.*→ B/, "capture should confirm the saved binding");
    let stored = JSON.parse(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY));
    assert.deepEqual(stored.bindings.toggleOriginal, ["KeyB"], "custom binding should persist to localStorage");
    assert.deepEqual(stored.bindings.redo, ["Ctrl+Shift+KeyZ", "Ctrl+KeyY"], "untouched aliases should stay intact");

    // Conflict is rejected and capture stays active until Escape cancels.
    await page.locator('[data-hotkey-action="compareToggle"]').click();
    await page.keyboard.press("b");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /уже назначена действию «Оригинал \/ результат \(Редактор\)»/, "conflict should name the action already using the combo");
    assert.equal(await page.locator("#hotkeyStatus").evaluate(el => el.classList.contains("is-error")), true, "conflict status should be visibly marked as an error");
    assert.equal(await page.locator('[data-hotkey-action="compareToggle"]').evaluate(el => el.classList.contains("is-capturing")), true, "conflict should keep capture open for another key");
    await page.keyboard.press("Escape");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /отменено/, "Escape should cancel capture");
    assert.equal(await page.locator(".hotkey-binding.is-capturing").count(), 0, "capture state should clear after cancellation");
    assert.equal((await page.locator('[data-hotkey-action="compareToggle"]').textContent()).trim(), "C", "conflicting action should keep its original binding");

    // Browser-reserved combo is rejected.
    await page.locator('[data-hotkey-action="openHelp"]').click();
    await page.keyboard.press("Control+r");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /занята браузером/, "browser-reserved combo should be rejected");
    assert.equal(await page.locator(".hotkey-binding.is-capturing").count(), 1, "reserved combo should not leave capture mode");
    await page.keyboard.press("Escape");

    // Backspace clears a binding.
    await page.locator('[data-hotkey-action="exportGif"]').click();
    await page.keyboard.press("Backspace");
    assert.equal((await page.locator('[data-hotkey-action="exportGif"]').textContent()).trim(), "Не назначено", "Backspace should clear the binding");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /очищено/, "clearing should be confirmed");
    await page.locator("#hotkeysDone").click();
    assert.equal(await page.locator("#hotkeysModal").isVisible(), false, "Done should close the hotkeys modal");

    // Custom shortcut works, old default no longer fires.
    await page.locator("#pageTitle").click();
    const originalBefore = await page.locator("#toggleOriginal").textContent();
    await page.keyboard.press("b");
    assert.notEqual(await page.locator("#toggleOriginal").textContent(), originalBefore, "new B binding should toggle original");
    const originalAfterB = await page.locator("#toggleOriginal").textContent();
    await page.keyboard.press("v");
    assert.equal(await page.locator("#toggleOriginal").textContent(), originalAfterB, "old V binding must not fire after rebinding");
    await page.keyboard.press("b");

    // Reload keeps custom bindings; guide reflects them.
    await page.reload({ waitUntil: "load" });
    await waitForApp(page);
    await page.locator("#helpBtn").click();
    const customHelp = await page.locator("#helpKeys").textContent();
    assert.match(customHelp, /B Оригинал \/ результат \(Редактор\)/, "guide should show the rebound shortcut after reload");
    await page.locator("#helpHotkeys").click();
    await page.waitForFunction(() => !document.querySelector("#hotkeysModal").classList.contains("hidden"));
    assert.equal((await page.locator('[data-hotkey-action="toggleOriginal"]').textContent()).trim(), "B");
    assert.equal((await page.locator('[data-hotkey-action="exportGif"]').textContent()).trim(), "Не назначено");
    await page.locator("#hotkeysDone").click();

    // Command palette action opens the same modal.
    await page.keyboard.press("Control+K");
    await page.locator("#commandInput").fill("настроить горячие");
    await page.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Настроить горячие клавиши");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("#hotkeysModal").classList.contains("hidden") && document.querySelector("#commandModal").classList.contains("hidden"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("#hotkeysModal").classList.contains("hidden"));

    // User backup includes custom bindings and validates them on import.
    await page.locator("#themeMenu > summary").click();
    const [backupDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page.locator("#exportUserBackup").click()
    ]);
    const backupBytes = fs.readFileSync(await backupDownload.path());
    const backupDoc = JSON.parse(backupBytes.toString("utf8"));
    assert.deepEqual(backupDoc.data[STORAGE_KEY].bindings.toggleOriginal, ["KeyB"], "user backup should include custom hotkeys");
    assert.deepEqual(backupDoc.data[STORAGE_KEY].bindings.exportGif, [], "user backup should preserve cleared hotkeys");

    // Reset restores defaults with confirmation.
    await page.locator("#themeMenu > summary").click();
    await openHotkeysFromGuide(page);
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#hotkeysReset").click();
    await page.waitForFunction(() => document.querySelector('[data-hotkey-action="toggleOriginal"]')?.textContent.trim() === "V");
    assert.equal((await page.locator('[data-hotkey-action="exportGif"]').textContent()).trim(), "G", "reset should restore cleared binding");
    assert.match(await page.locator("#hotkeyStatus").textContent(), /сброшены по умолчанию/);
    await page.locator("#hotkeysDone").click();

    // Import backup brings custom bindings back after reload.
    page.once("dialog", dialog => dialog.accept());
    const reloaded = page.waitForEvent("load", { timeout: 10000 });
    await page.locator("#userBackupInput").setInputFiles({ name: "hotkeys-backup.json", mimeType: "application/json", buffer: backupBytes });
    await reloaded;
    await waitForApp(page);
    await openHotkeysFromGuide(page);
    assert.equal((await page.locator('[data-hotkey-action="toggleOriginal"]').textContent()).trim(), "B", "backup import should restore custom hotkey bindings");
    assert.equal((await page.locator('[data-hotkey-action="exportGif"]').textContent()).trim(), "Не назначено", "backup import should restore cleared bindings");
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#hotkeysReset").click();
    await page.waitForFunction(() => document.querySelector('[data-hotkey-action="toggleOriginal"]')?.textContent.trim() === "V");
    await page.locator("#hotkeysDone").click();

    assert.deepEqual(errors, [], "hotkey customization scenarios should not create page errors");
    console.log("Hotkey tests passed: defaults, rebind, conflict/reserved rejection, clear, persistence, palette action, reset and backup round-trip.");
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
