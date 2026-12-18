const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const TOUR_SELECTORS = ["#canvaswrap", "#algorithm", "#creativeActions", "#advancedToggle", "#animationDock", "#topExport"];
const WORKSPACE_TOURS = {
  presets: ["#presetSearch", "#presetCategories", "#presetGrid", "#savePresetLibrary"],
  shape: ["#canvaswrap", "#shapeControl", "#topExport"],
  script: ["#canvaswrap", "#asciiControl", "#topExport"],
  batch: ["#batchDrop", "#batchConcurrency", "#batchReport"],
  video: ["#videoOpen", "#videoStage", "#videoExportOffline", "#animationDock"],
  live: ["#liveStart", "#liveStage", "#liveHint"]
};
const APP_VERSION = "2.13.0";

async function openTourFromPalette(page) {
  await page.locator("#commandBtn").click();
  await page.waitForFunction(() => !document.querySelector("#commandModal").classList.contains("hidden"));
  await page.locator("#commandInput").fill("интерактивный тур");
  await page.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Интерактивный тур");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__tgrmTourStatus?.().active === true && document.querySelector("#commandModal").classList.contains("hidden"));
}

async function readTourGeometry(page) {
  return page.evaluate(() => {
    const card = document.querySelector("#tourCard").getBoundingClientRect();
    const spotEl = document.querySelector("#tourSpot");
    const spot = spotEl.getBoundingClientRect();
    const selector = window.__tgrmTourStatus?.().selector || "";
    const target = selector ? document.querySelector(selector)?.getBoundingClientRect() : null;
    return {
      status: window.__tgrmTourStatus?.(),
      spotDisplay: spotEl.style.display,
      spot: { left: spot.left, top: spot.top, width: spot.width, height: spot.height, right: spot.right, bottom: spot.bottom },
      card: { left: card.left, top: card.top, width: card.width, height: card.height, right: card.right, bottom: card.bottom },
      target: target ? { left: target.left, top: target.top, right: target.right, bottom: target.bottom, width: target.width, height: target.height } : null,
      viewport: { width: innerWidth, height: innerHeight }
    };
  });
}

function assertGeometry(geometry, label) {
  assert.ok(geometry.status?.active, label + ": tour should be active");
  assert.ok(geometry.target && geometry.target.width > 4 && geometry.target.height > 4, label + ": tour target should have a real box");
  assert.equal(geometry.spotDisplay, "block", label + ": spotlight should be visible");
  assert.ok(geometry.spot.width > 8 && geometry.spot.height > 8, label + ": spotlight should have a non-trivial size");
  assert.ok(geometry.card.left >= -1 && geometry.card.top >= -1 && geometry.card.right <= geometry.viewport.width + 1 && geometry.card.bottom <= geometry.viewport.height + 1,
    label + ": tour card should stay inside the viewport");
  assert.ok(geometry.card.width >= 240 && geometry.card.height >= 100, label + ": tour card should remain readable");
}

async function walkTour(page, label) {
  for (let step = 1; step <= 6; step++) {
    await page.waitForTimeout(180);
    const geometry = await readTourGeometry(page);
    assert.equal(geometry.status.step, step, `${label}: expected step ${step}`);
    assert.equal(geometry.status.selector, TOUR_SELECTORS[step - 1], `${label}: step ${step} should target ${TOUR_SELECTORS[step - 1]}`);
    assertGeometry(geometry, `${label} step ${step}`);
    if (step < 6) await page.keyboard.press("ArrowRight");
  }
  assert.match(await page.locator("#tourNext").textContent(), /Готово/, label + ": final step should offer finish");
  await page.locator("#tourNext").click();
  await page.waitForFunction(() => window.__tgrmTourStatus?.().active === false && document.querySelector("#tourOverlay").classList.contains("hidden"));
}

(async () => {
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const allErrors = [];
  const track = (page, label) => page.on("pageerror", error => allErrors.push(`${label}: ${error.stack || error.message}`));
  try {
    // Desktop: selector contract, fresh-profile behavior, tour geometry.
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktop.newPage();
    track(page, "desktop");
    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    const missingSelectors = await page.evaluate(selectors => selectors.filter(selector => !document.querySelector(selector)), TOUR_SELECTORS);
    assert.deepEqual(missingSelectors, [], "every tour selector must exist in the Editor DOM");
    await page.waitForTimeout(850);
    assert.equal(await page.locator("#whatsNewModal").isVisible(), false, "fresh profiles should not be interrupted by What's New");
    assert.equal(await page.locator("#helpBtn").evaluate(el => el.classList.contains("has-news")), false, "fresh profiles should not show the news dot");
    assert.equal(await page.evaluate(() => localStorage.getItem("tgrmlither-last-seen-version")), APP_VERSION, "fresh profiles should record the current version silently");
    await openTourFromPalette(page);
    await walkTour(page, "desktop");
    assert.equal(await page.locator("#animationHelp").evaluate(el => el.open), false, "tour should restore the animation guide after closing");

    // Every workspace has its own tour step set with verified selectors and geometry.
    for (const [workspace, expectedSelectors] of Object.entries(WORKSPACE_TOURS)) {
      await page.locator(`.topnav [data-mode="${workspace}"]`).click();
      await page.waitForFunction(target => document.body.dataset.mode === target, workspace);
      await page.waitForTimeout(120);
      await openTourFromPalette(page);
      const status = await page.evaluate(() => window.__tgrmTourStatus?.());
      assert.equal(status.mode, workspace, `${workspace} tour should stay in its workspace`);
      assert.equal(status.total, expectedSelectors.length, `${workspace} tour should expose the expected step count`);
      for (let step = 0; step < expectedSelectors.length; step++) {
        await page.waitForTimeout(180);
        const geometry = await readTourGeometry(page);
        assert.equal(geometry.status.step, step + 1, `${workspace} tour step ${step + 1} index`);
        assert.equal(geometry.status.mode, workspace, `${workspace} tour mode should stay stable`);
        assert.equal(geometry.status.selector, expectedSelectors[step], `${workspace} tour step ${step + 1} should target ${expectedSelectors[step]}`);
        assertGeometry(geometry, `${workspace} step ${step + 1}`);
        if (step < expectedSelectors.length - 1) await page.keyboard.press("ArrowRight");
      }
      await page.locator("#tourNext").click();
      await page.waitForFunction(() => window.__tgrmTourStatus?.().active === false && document.querySelector("#tourOverlay").classList.contains("hidden"));
    }
    await desktop.close();

    // Mobile portrait and short landscape: every tour step must stay usable.
    for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }, { width: 844, height: 390 }]) {
      const mobile = await browser.newContext({ viewport });
      const mobilePage = await mobile.newPage();
      track(mobilePage, `mobile ${viewport.width}x${viewport.height}`);
      await mobilePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
      await mobilePage.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
      await openTourFromPalette(mobilePage);
      await walkTour(mobilePage, `mobile ${viewport.width}x${viewport.height}`);
      await mobile.close();
    }

    // Existing 2.10 profile with no stored version marker: auto-show must still trigger.
    const upgrade = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const upgradePage = await upgrade.newPage();
    track(upgradePage, "upgrade");
    await upgradePage.addInitScript(() => {
      try { localStorage.setItem("tgrmlithering-workspaces", JSON.stringify({ editor: { algorithm: "floyd" } })); localStorage.removeItem("tgrmlither-last-seen-version"); } catch (error) {}
    });
    await upgradePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await upgradePage.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    await upgradePage.waitForFunction(() => !document.querySelector("#whatsNewModal").classList.contains("hidden"), null, { timeout: 4000 });
    assert.equal(await upgradePage.locator("#helpBtn").evaluate(el => el.classList.contains("has-news")), false, "opening What's New should clear the news dot");
    assert.equal(await upgradePage.evaluate(() => localStorage.getItem("tgrmlither-last-seen-version")), APP_VERSION, "auto-shown What's New should record the seen version");
    await upgradePage.keyboard.press("Escape");
    await upgrade.close();

    // If another dialog blocks auto-show, the help-button news dot remains until manual open.
    const blocked = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const blockedPage = await blocked.newPage();
    track(blockedPage, "blocked");
    await blockedPage.addInitScript(() => {
      try { localStorage.setItem("tgrmlithering-workspaces", JSON.stringify({ editor: {} })); localStorage.removeItem("tgrmlither-last-seen-version"); } catch (error) {}
      window.addEventListener("load", () => { setTimeout(() => document.querySelector("#helpBtn")?.click(), 80); });
    });
    await blockedPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await blockedPage.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    await blockedPage.waitForFunction(() => !document.querySelector("#helpModal").classList.contains("hidden"), null, { timeout: 3000 });
    await blockedPage.waitForTimeout(900);
    assert.equal(await blockedPage.locator("#whatsNewModal").isVisible(), false, "What's New should not stack on top of another dialog");
    assert.equal(await blockedPage.locator("#helpBtn").evaluate(el => el.classList.contains("has-news")), true, "blocked auto-show should leave a news dot on the help button");
    assert.equal(await blockedPage.evaluate(() => localStorage.getItem("tgrmlither-last-seen-version")), null, "blocked auto-show should stay unseen until opened");
    await blockedPage.locator("#helpDone").click();
    await blockedPage.locator("#helpBtn").click();
    await blockedPage.locator("#helpWhatsNew").click();
    assert.equal(await blockedPage.locator("#whatsNewModal").isVisible(), true, "manual What's New should open from the guide");
    assert.equal(await blockedPage.locator("#helpBtn").evaluate(el => el.classList.contains("has-news")), false, "manual open should clear the news dot");
    assert.equal(await blockedPage.evaluate(() => localStorage.getItem("tgrmlither-last-seen-version")), APP_VERSION, "manual open should record the seen version");
    await blockedPage.keyboard.press("Escape");
    await blocked.close();

    assert.deepEqual(allErrors, [], "UI contract checks should not create page errors");
    console.log("UI contract tests passed: tour selectors, desktop + mobile portrait/landscape geometry, reliable What's New upgrade detection and news dot.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
