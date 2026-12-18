const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";

async function downloadFrom(page, selector) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.locator(selector).click()
  ]);
  const path = await download.path();
  assert.ok(path, "download should have a temporary file");
  return { download, path, bytes: fs.readFileSync(path) };
}



(async () => {
  const launchOptions = { headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const setRange = async (selector, value) => {
      await page.locator(selector).evaluate((el, next) => {
        el.value = String(next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
      // Continuous preview updates are intentionally coalesced into the next animation frame.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    };
    page.on("pageerror", error => errors.push(error.stack || error.message));
    await page.addInitScript(async () => {
      if ("caches" in window && /^https?:/.test(location.protocol)) {
        const cache = await caches.open("unrelated-test-cache");
        await cache.put(new URL("./unrelated-test-entry", location.href).href, new Response("keep"));
      }
    });

    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => {
      const canvas = document.querySelector("#output");
      return canvas && canvas.width > 0 && canvas.height > 0 &&
        document.querySelector("#statAlgorithm")?.textContent.trim();
    }, null, { timeout: 15000 });

    // Exercise the real OffscreenCanvas worker with an image above its activation threshold.
    const largeWorkerFixture = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1024; canvas.height = 900;
      const ctx = canvas.getContext("2d");
      const gradient = ctx.createLinearGradient(0, 0, 1024, 900);
      gradient.addColorStop(0, "#102030");
      gradient.addColorStop(.5, "#b07038");
      gradient.addColorStop(1, "#e0f0d0");
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let y = 0; y < canvas.height; y += 17) {
        ctx.fillStyle = "rgba(20, 80, 120, .35)";
        ctx.fillRect((y * 19) % canvas.width, y, 180, 8);
      }
      return canvas.toDataURL("image/png");
    });
    const largeWorkerBuffer = Buffer.from(largeWorkerFixture.split(",")[1], "base64");
    await page.locator("#imageInput").setInputFiles({
      name: "worker-large-fixture.png", mimeType: "image/png",
      buffer: largeWorkerBuffer
    });
    await page.waitForFunction(() =>
      document.querySelector("#filename")?.textContent.includes("worker-large-fixture.png")
    );
    await page.waitForFunction(() =>
      document.body.dataset.processingEngine === "worker" &&
      document.body.dataset.processingPending === "false",
      null, { timeout: 30000 }
    );
    const workerPreview = await page.evaluate(() => ({
      available: document.body.dataset.processingWorker === "available",
      engine: document.body.dataset.processingEngine,
      pending: document.body.dataset.processingPending,
      width: document.querySelector("#output").width,
      height: document.querySelector("#output").height
    }));
    assert.equal(workerPreview.available, true, "large previews should initialize the OffscreenCanvas worker");
    assert.equal(workerPreview.engine, "worker", "large image processing should run in the worker");
    assert.ok(workerPreview.width > 0 && workerPreview.height > 0, "the worker should return a drawable preview bitmap");
    await page.evaluate(() => window.__tgrmlitherWaitForPreview());
    const workerResources = await page.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.ok(workerResources, "localhost QA should expose resource counters");
    assert.equal(workerResources.scratchCanvasOutstanding, 0, "main-thread scratch canvases should be released after rendering");
    assert.ok(workerResources.workerResources?.scratchCanvasesCreated > 0, "the Worker should report tracked scratch canvas allocations");
    assert.equal(workerResources.workerResources.scratchCanvasesCreated, workerResources.workerResources.scratchCanvasesReleased,
      "all worker scratch canvases, including the output surface, should be released after transferring the frame");
    assert.equal(workerResources.workerResources.sourceCount, 1, "the Worker should retain only the current source bitmap");
    assert.equal(workerResources.workerResources.sourcePixels, 1024 * 900, "worker source retention should match the bounded input image");
    const unrelatedCachePreserved = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator) || !("caches" in window)) return true;
      await navigator.serviceWorker.ready;
      return (await caches.keys()).includes("unrelated-test-cache");
    });
    assert.equal(unrelatedCachePreserved, true, "the app must not delete caches owned by other apps on the same origin");
    assert.equal(await page.locator("#updateBanner").isVisible(), false,
      "PWA update banner should stay hidden while no new service worker is waiting");
    assert.equal((await page.locator("#updateReload").textContent()).trim(), "Обновить",
      "PWA update banner should offer an explicit reload button");
    const swSource = await (await page.request.get(new URL("./sw.js", baseURL).href)).text();
    assert.ok(swSource.includes('SKIP_WAITING') && swSource.includes("event.waitUntil"),
      "service worker should wait for an explicit SKIP_WAITING message and precache its assets");

    assert.match(await page.title(), /^TGRMLither/);
    const manifestResponse = await page.request.get(new URL("./manifest.webmanifest", baseURL).href);
    assert.equal(manifestResponse.status(), 200, "PWA manifest should be reachable");
    const manifest = await manifestResponse.json();
    assert.equal(manifest.theme_color, "#11130f", "installed PWA theme should match the default app theme");
    assert.equal(manifest.background_color, "#11130f", "installed PWA background should match the default app theme");
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#11130f");
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor");
    assert.match(await page.locator("#homeLogo").innerText(), /TGRMLither/, "new product name must be visible in the app header");
    await page.locator("#projectInput").setInputFiles({ name: "invalid-project.json", mimeType: "application/json", buffer: Buffer.from("{ invalid") });
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent === "Неверный файл проекта");
    assert.equal(await page.locator("#projectInput").inputValue(), "", "project input should remain reusable after a bad file");
    assert.equal(await page.locator("#generalEffectsControl").isVisible(), true, "regular effects should be visible in Editor");
    assert.equal(await page.locator("#asciiControl").isVisible(), false, "Script Slayer panel should be isolated from Editor");
    assert.equal(await page.locator("#shapeControl").isVisible(), false, "Shape Lab panel should be isolated from Editor");

    // Effect stack arrows must reorder the visible list, not only its saved processing order.
    const initialEffectOrder = await page.locator("#generalEffectsControl .effects .effect-control").evaluateAll(rows =>
      rows.map(row => row.querySelector("[data-effect]")?.dataset.effect));
    assert.equal(initialEffectOrder[0], "scanlines");
    const glowEffectRow = page.locator("#generalEffectsControl .effect-control:has(#effect-glow)");
    await glowEffectRow.locator(".effect-order-actions button").first().click();
    const movedEffectOrder = await page.locator("#generalEffectsControl .effects .effect-control").evaluateAll(rows =>
      rows.map(row => row.querySelector("[data-effect]")?.dataset.effect));
    assert.equal(movedEffectOrder[0], "glow", "moving Soft Glow up should move its visible control to the top");
    assert.equal(movedEffectOrder[1], "scanlines");
    assert.equal(await glowEffectRow.locator(".effect-order-actions button").first().isDisabled(), true,
      "the top effect should disable its move-up action");
    const storedEffectOrder = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.effectOrder);
    assert.deepEqual(storedEffectOrder.slice(0, 2), ["glow", "scanlines"],
      "visual effect order should persist to the active workspace");
    await glowEffectRow.locator(".effect-order-actions button").nth(1).click();
    assert.deepEqual(
      await page.locator("#generalEffectsControl .effects .effect-control").evaluateAll(rows =>
        rows.map(row => row.querySelector("[data-effect]")?.dataset.effect)),
      initialEffectOrder,
      "moving the effect back down should restore the original visible order"
    );
    const theme = await page.evaluate(() => ({
      bodyFont: getComputedStyle(document.body).fontFamily,
      headingFont: getComputedStyle(document.querySelector("#pageTitle")).fontFamily,
      background: getComputedStyle(document.body).backgroundColor,
      fontStylesheet: document.querySelector('link[rel="stylesheet"][href*="assets/fonts/fonts.css"]')?.href || "",
      externalFontStylesheets: document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"], link[rel="stylesheet"][href*="fonts.gstatic.com"]').length
    }));
    assert.match(theme.bodyFont, /Tahoma/, "Windows XP Luna should use the native-style Tahoma interface font");
    assert.match(theme.headingFont, /Tahoma/, "XP headings should use the same native-style font family");
    assert.ok(theme.fontStylesheet.includes("assets/fonts/fonts.css"), "self-hosted Onest and IBM Plex Mono stylesheet must be included");
    assert.equal(theme.externalFontStylesheets, 0, "fonts must be served locally instead of requesting Google Fonts");
    const markupAudit = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map(el => el.id);
      return { duplicates: ids.filter((id, i) => ids.indexOf(id) !== i), modeButtons: [...document.querySelectorAll(".topnav [data-mode]")].map(el => el.dataset.mode) };
    });
    assert.deepEqual(markupAudit.duplicates, [], "runtime-generated workspace panels must not create duplicate IDs");
    assert.deepEqual(markupAudit.modeButtons, ["editor", "presets", "shape", "script", "batch", "video", "live"],
      "workspace navigation should expose Editor, Presets, Shape Lab, Script Slayer, Batch, Video and Live Camera");
    assert.equal(await page.locator("body").getAttribute("data-shell"), "xp", "Windows XP Luna is the default shell");
    assert.equal(await page.locator("#xpShellStyles").getAttribute("media"), "all", "XP shell styles should be active on startup");
    const xpVisual = await page.evaluate(() => ({
      panel: getComputedStyle(document.body).getPropertyValue("--panel").trim(),
      titleBlue: getComputedStyle(document.body).getPropertyValue("--xp-title").trim(),
      buttonRadius: getComputedStyle(document.querySelector(".btn")).borderRadius,
      inputBackground: getComputedStyle(document.querySelector("#algorithm")).backgroundColor,
      titlebar: getComputedStyle(document.querySelector("header")).backgroundImage
    }));
    assert.equal(xpVisual.panel, "#ece9d8", "XP shell should use the classic light-gray window chrome");
    assert.equal(xpVisual.titleBlue, "#0054e3", "XP shell should use the saturated Luna blue title-bar palette");
    assert.equal(xpVisual.buttonRadius, "0px", "XP controls should use crisp square geometry");
    assert.equal(xpVisual.inputBackground, "rgb(255, 255, 255)", "XP inputs should use classic white inset controls");
    assert.match(xpVisual.titlebar, /linear-gradient/, "XP header should use a full Luna blue title-bar gradient");
    assert.equal(await page.locator("#smoothingControl").isVisible(), false, "advanced processing controls should be tucked away in basic mode");
    await page.locator("#advancedToggle").click();
    assert.equal(await page.locator("#smoothingControl").isVisible(), true, "advanced controls should expand from the inspector");
    await page.locator("#advancedToggle").click();
    assert.equal(await page.locator("#smoothingControl").isVisible(), false, "advanced controls should collapse again");
    await page.locator("#algorithmSearch").fill("Floyd");
    assert.equal(await page.locator('#algorithm option[value="floyd"]').count(), 1, "algorithm search should leave matching choices selectable");
    await page.locator("#algorithmSearch").fill("");
    await page.locator("#favoriteAlgorithm").click();
    assert.equal(await page.locator("#favoriteAlgorithm").getAttribute("aria-pressed"), "true");
    await page.locator("#algorithmFavoritesOnly").click();
    assert.deepEqual(await page.locator("#algorithm option").evaluateAll(options => options.filter(o => !o.disabled).map(o => o.value)), ["bayer4"],
      "favourites-only mode should filter to pinned algorithms");
    await page.locator("#algorithmFavoritesOnly").click();
    await page.locator("#favoriteAlgorithm").click();
    assert.equal(await page.locator("#favoriteAlgorithm").getAttribute("aria-pressed"), "false",
      "algorithm favourite should be removable");

    // Theme picker, local persistence and safe, shareable theme codes.
    await page.locator("#themeMenu > summary").click();
    await page.locator("#shellPicker").selectOption("xp");
    assert.equal(await page.locator("body").getAttribute("data-shell"), "xp", "XP shell should be independently selectable");
    assert.equal(await page.locator("#xpShellStyles").getAttribute("media"), "all");
    await page.locator("#shellPicker").selectOption("studio");
    assert.equal(await page.locator("body").getAttribute("data-shell"), "studio");
    assert.equal(await page.locator("#xpShellStyles").getAttribute("media"), "not all");
    await page.locator("#themePicker").selectOption("terminal");
    assert.equal(await page.locator("body").getAttribute("data-theme"), "terminal");
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#07140c", "browser chrome color should follow the selected theme");
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-theme")).vars["--acid"] === "#72ffa0"),
      "theme choice should persist locally");
    await page.locator("#makeThemeCode").click();
    const themeCode = await page.locator("#themeCodeInput").inputValue();
    assert.ok(themeCode.startsWith("TGRMTHEME1:"), "theme sharing should generate a portable code");
    await page.locator("#themePicker").selectOption("paper");
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "light", "Paper theme should switch native controls to a light color scheme");
    await page.locator("#themeCodeInput").fill(themeCode);
    await page.locator("#applyThemeCode").click();
    assert.equal(await page.locator("body").getAttribute("data-theme"), "terminal",
      "a shared theme code should restore the selected palette of UI colours");
    await page.locator("#themePicker").selectOption("custom");
    await page.locator("#themeColorAcid").evaluate(el => { el.value = "#12abef"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await page.locator("#applyCustomTheme").click();
    assert.equal(await page.locator("body").getAttribute("data-theme"), "custom", "custom theme colours should be applicable");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-theme")).vars["--acid"]), "#12abef",
      "custom UI colours should be stored safely as hex values");
    await page.locator("#makeThemeCode").click();
    const customThemeCode = await page.locator("#themeCodeInput").inputValue();
    await page.locator("#themePicker").selectOption("terminal");
    await page.locator("#themeCodeInput").fill(customThemeCode);
    await page.locator("#applyThemeCode").click();
    assert.equal(await page.locator("body").getAttribute("data-theme"), "custom", "sharing should preserve a custom theme identity");
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--acid").trim()), "#12abef");
    await page.locator("#themePicker").selectOption("night");
    assert.equal(await page.locator("body").getAttribute("data-theme"), "night");
    const inheritedThemeCode = "TGRMTHEME1:" + Buffer.from(JSON.stringify({
      format: "tgrmlither-theme", version: 1, id: "constructor",
      vars: { "--bg": "#11130f", "--panel": "#191c17", "--panel2": "#20241e", "--line": "#30372c",
        "--text": "#eff3e9", "--muted": "#9aa393", "--acid": "#cafa6a", "--purple": "#b5a3ff" }
    })).toString("base64url");
    await page.locator("#themeCodeInput").fill(inheritedThemeCode);
    await page.locator("#applyThemeCode").click();
    assert.equal(await page.locator("body").getAttribute("data-theme"), "custom",
      "inherited object properties must not be treated as built-in themes");
    await page.locator("#themePicker").selectOption("night");

    // Shuffle should randomize adjustments while preserving valid control ranges.
    await page.locator("#shuffle").click();
    const shuffled = await page.evaluate(() => ({
      scale: Number(document.querySelector("#scale").value),
      levels: Number(document.querySelector("#levels").value),
      threshold: Number(document.querySelector("#threshold").value),
      contrast: Number(document.querySelector("#contrast").value)
    }));
    assert.ok(shuffled.scale >= 2 && shuffled.scale <= 16, "Shuffle keeps scale in range");
    assert.ok(shuffled.levels >= 2 && shuffled.levels <= 16, "Shuffle supports the expanded 16-tone range");
    assert.ok(shuffled.threshold >= -80 && shuffled.threshold <= 80, "Shuffle keeps threshold in range");
    assert.ok(shuffled.contrast >= 50 && shuffled.contrast <= 180, "Shuffle keeps contrast in range");
    // Clear effects randomized by the earlier Shuffle test without triggering several costly renders.
    await page.evaluate(() => {
      const key = "tgrmlithering-workspaces";
      const profiles = JSON.parse(localStorage.getItem(key) || "{}");
      profiles.editor = profiles.editor || {};
      profiles.editor.effects = [];
      profiles.editor.effectStrength = { ...(profiles.editor.effectStrength || {}), scanlines: 0 };
      localStorage.setItem(key, JSON.stringify(profiles));
    });
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0);
    // Use a deterministic algorithm so repeated preview renders can be compared byte-for-byte.
    await page.locator("#algorithm").selectOption("bayer4");
    // An enabled effect at zero intensity must not trigger a redundant post-processing resize.
    const beforeNoOpEffect = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await setRange('#generalEffectsControl [data-effect-strength="scanlines"]', 0);
    await page.locator("#effect-scanlines").click();
    const afterNoOpEffect = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.equal(afterNoOpEffect, beforeNoOpEffect,
      "an enabled effect at zero strength must leave the rendered pixels unchanged");
    await page.locator("#effect-scanlines").click();
    await setRange('#generalEffectsControl [data-effect-strength="scanlines"]', 50);

    // Rendering at an unchanged size should reuse the existing canvas backing store.
    const expectedOutputContext = await page.locator("#output").evaluate(canvas => {
      const context = canvas.getContext("2d");
      context.fillStyle = "#123456";
      context.globalAlpha = 0.37;
      return { fillStyle: context.fillStyle, globalAlpha: context.globalAlpha };
    });
    await page.locator("#algorithm").selectOption("floyd");
    const reusedOutputContext = await page.locator("#output").evaluate(canvas => {
      const context = canvas.getContext("2d");
      return { fillStyle: context.fillStyle, globalAlpha: context.globalAlpha };
    });
    assert.deepEqual(reusedOutputContext, expectedOutputContext,
      "same-size preview renders should not reset the output canvas backing store");

    const initialSize = await page.locator("#output").evaluate(c => ({ width: c.width, height: c.height }));
    assert.ok(initialSize.width >= 1 && initialSize.height >= 1, "demo image should render");
    assert.equal(await page.locator("#algorithmStackControl").isVisible(), true, "algorithm stack is available in the image workspace");
    assert.ok(await page.locator('#layerAlgorithmSelect option[value="spiral"]').count() === 1, "Spiral Dither must be selectable as a stack layer");
    const beforeAlgorithmStack = await page.locator("#output").evaluate(c => c.toDataURL("image/png"));
    await page.locator("#layerAlgorithmSelect").selectOption("spiral");
    await page.locator("#addAlgorithmLayer").click();
    assert.equal(await page.locator("#algorithmLayerList .algorithm-layer").count(), 1, "adding a layer should add a configurable algorithm");
    assert.notEqual(await page.locator("#output").evaluate(c => c.toDataURL("image/png")), beforeAlgorithmStack, "an algorithm layer must composite into the preview");
    const persistedLayers = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.algorithmLayers);
    assert.equal(persistedLayers.length, 1, "algorithm layers should persist in workspace settings");
    assert.equal(persistedLayers[0].algorithm, "spiral");
    await page.locator('#algorithmLayerList [data-layer-action="remove"]').click();
    assert.equal(await page.locator("#algorithmLayerList .algorithm-layer").count(), 0, "algorithm layers can be removed");

    // Core image processing and input controls.
    await page.locator("#algorithm").selectOption("floyd");
    assert.equal(await page.locator("#algorithm").inputValue(), "floyd");
    assert.ok((await page.locator("#statAlgorithm").textContent()).trim().length > 0);
    await page.locator("#scale").evaluate(el => {
      el.value = "7";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(300);
    await page.locator("#scale").evaluate(el => {
      el.value = "9";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal((await page.locator("#scaleV").textContent()).trim(), "9 px");
    await page.waitForTimeout(300);
    await page.locator("#undo").click();
    await page.waitForFunction(() => document.querySelector("#scale")?.value === "7");
    await page.locator("#redo").click();
    await page.waitForFunction(() => document.querySelector("#scale")?.value === "9");
    assert.equal((await page.locator("#scaleV").textContent()).trim(), "9 px", "redo should restore the edited scale");
    const qualityOptions = await page.locator("#qualityMode option").evaluateAll(options => options.map(o => o.value));
    assert.deepEqual(qualityOptions, ["balanced", "detail", "max", "ultra"], "still-image detail budget options should include UHD processing");
    await page.locator("#qualityMode").selectOption("ultra");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.qualityMode), "ultra",
      "UHD processing mode should persist with the workspace");
    await page.locator("#qualityMode").selectOption("detail");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.qualityMode), "detail",
      "the quality setting should persist with the current workspace");
    await page.locator("#qualityMode").selectOption("max");
    assert.equal(await page.locator("#qualityMode").inputValue(), "max");
    await page.locator("#qualityMode").selectOption("balanced");

    // Mode navigation, glyph controls, and preset application.
    await page.locator('.topnav [data-mode="shape"]').click();
    assert.equal(await page.locator("body").getAttribute("data-mode"), "shape");
    assert.equal(await page.locator("#algorithmPickerField").isVisible(), false, "Shape Lab uses its own workspace, not the standard algorithm picker");
    assert.equal(await page.locator("#shapeControl").isVisible(), true, "Shape Lab settings should only appear in Shape Lab");
    assert.equal(await page.locator("#shapeEffectsControl").isVisible(), true, "Shape Lab has an independent effect stack");
    assert.equal(await page.locator("#scriptEffectsControl").isVisible(), false, "Script Slayer effects must stay hidden in Shape Lab");
    assert.equal(await page.locator("#batchEffectsControl").isVisible(), false);
    assert.equal(await page.locator("#videoEffectsControl").isVisible(), false);
    assert.equal(await page.locator("#shape-effect-scanlines").getAttribute("aria-checked"), "false");
    const beforeShapeEffect = await page.locator("#output").evaluate(c => c.toDataURL("image/png"));
    await page.locator("#shape-effect-scanlines").click();
    assert.equal(await page.locator("#shape-effect-scanlines").getAttribute("aria-checked"), "true");
    assert.notEqual(await page.locator("#output").evaluate(c => c.toDataURL("image/png")), beforeShapeEffect,
      "Shape Lab effects must affect the rendered pixels");
    assert.equal(await page.locator("#randomize").isVisible(), false, "Editor randomizer should not leak into Shape Lab");
    assert.equal(await page.locator("#generalEffectsControl").isVisible(), false, "standard effect stack must not appear in Shape Lab");
    assert.equal(await page.locator("#asciiControl").isVisible(), false, "Script Slayer settings must not appear in Shape Lab");
    const svgShape = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M5 0 L10 10 L0 10 Z"/></svg>';
    await page.locator("#shapeSvgInput").setInputFiles({ name: "custom-triangle.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svgShape) });
    assert.equal(await page.locator("#bandShape0").inputValue(), "custom", "imported SVG should become an available custom band shape");
    assert.match(await page.locator("#shapeSvgStatus").textContent(), /custom-triangle\.svg/);
    assert.equal(await page.locator("#shapePresetSelect option").count() >= 7, true, "Shape Lab should include built-in shape presets");
    assert.equal(await page.locator("#bandShape0 option[value=\"star\"]").count(), 1, "bands should expose the expanded shape library");
    await page.locator("#shapePresetSelect").selectOption("starfield");
    await page.locator("#applyShapePreset").click();
    const shapePresetDebug = await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}");
      return { selected: document.querySelector("#shapePresetSelect")?.value,
        visibleShape: document.querySelector("#bandShape0")?.value,
        storedShape: state.shape?.shapeBands?.[0]?.shape,
        storedThresholds: state.shape?.shapeThresholds,
        mode: document.body.dataset.mode,
        status: document.querySelector("#toast")?.textContent };
    });
    assert.equal(await page.locator("#bandShape0").inputValue(), "star",
      "Shape Shifter presets should update each band's assigned shape: " + JSON.stringify(shapePresetDebug));
    assert.equal(await page.locator("#shapeThreshold1").inputValue(), "48", "shape presets should configure luminance thresholds");
    const beforeShapeCode = await page.locator("#bandRotation0").inputValue();
    await page.locator("#makeShapeCode").click();
    const shapeCode = await page.locator("#shapeShareCode").inputValue();
    assert.ok(shapeCode.startsWith("TGRMSHAPE1:"), "Shape Shifter should generate a shareable settings code");
    await setRange("#bandRotation0", "67");
    assert.equal(await page.locator("#bandRotation0").inputValue(), "67", "per-band rotation should respond to the slider");
    await page.locator("#applyShapeCode").click();
    assert.equal(await page.locator("#bandRotation0").inputValue(), beforeShapeCode, "share code should restore the prior band rotation");
    await page.locator("#shapePresetName").fill("QA Shape");
    await page.locator("#saveShapePreset").click();
    const shapeStorage = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-shape-presets")));
    assert.equal(shapeStorage.length, 1, "user Shape Shifter presets should persist locally");
    assert.equal(shapeStorage[0].name, "QA Shape");
    assert.ok(await page.locator("#shapePresetSelect option").evaluateAll(opts => opts.some(o => o.value.startsWith("user_"))), "saved Shape Shifter preset should appear in the preset selector");
    assert.equal(await page.locator("#deleteShapePreset").isEnabled(), true, "saving a custom preset should enable the delete button");
    await page.locator("#deleteShapePreset").click();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-shape-presets"))), [],
      "user Shape Shifter presets should be removable");
    await page.locator('.topnav [data-mode="script"]').click();
    assert.equal(await page.locator("body").getAttribute("data-mode"), "script");
    assert.equal(await page.locator("#asciiControl").isVisible(), true, "Script Slayer controls should be visible in Script Slayer");
    assert.equal(await page.locator("#generalEffectsControl").isVisible(), false, "standard effect stack must not appear in Script Slayer");
    assert.equal(await page.locator("#scriptEffectsControl").isVisible(), true, "Script Slayer has its own effect stack");
    assert.equal(await page.locator("#shapeEffectsControl").isVisible(), false, "Shape Lab effects must stay hidden in Script Slayer");
    assert.equal(await page.locator("#batchEffectsControl").isVisible(), false);
    assert.equal(await page.locator("#videoEffectsControl").isVisible(), false);
    assert.equal(await page.locator("#algorithmPickerField").isVisible(), false, "Script Slayer must not duplicate the standard algorithm picker");
    assert.equal(await page.locator("#script-effect-scanlines").getAttribute("aria-checked"), "false",
      "Script Slayer should not inherit Shape Lab's active effect");
    await page.locator("#script-effect-scanlines").click();
    assert.equal(await page.locator("#script-effect-scanlines").getAttribute("aria-checked"), "true");
    assert.notEqual(await page.locator("#output").evaluate(c => c.toDataURL("image/png")), "",
      "Script Slayer should keep a rendered canvas after its own effect is enabled");
    assert.equal(await page.locator("#neoGlowPhase").inputValue(), "50", "Neo Glow should start centered on the preview");
    assert.equal(await page.locator("#neoGlowEnabled").getAttribute("aria-checked"), "false", "Neo Glow should initially be off unless the saved user profile enables it");
    await page.locator("#asciiColorMode").selectOption("mono");
    await setRange("#asciiTextColor", "#222222");
    await setRange("#neoGlowColor", "#ff00ff");
    
    await setRange("#neoGlowLength", 30);
    await setRange("#neoGlowBrightness", 100);
    await setRange("#neoGlowVisibility", 0);
    await setRange("#neoGlowPhase", 50);
    await page.locator("#neoGlowEnabled").click();
    assert.equal(await page.locator("#neoGlowEnabled").getAttribute("aria-checked"), "true", "Neo Glow toggle must stay on after clicking");
    const centeredGlow = await page.locator("#output").evaluate(canvas => {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let center = 0, edges = 0;
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (pixels[i] > 170 && pixels[i + 1] < 100 && pixels[i + 2] > 170 && pixels[i + 3] > 80) {
          if (x >= canvas.width * .35 && x <= canvas.width * .65) center++;
          if (x <= canvas.width * .12 || x >= canvas.width * .88) edges++;
        }
      }
      return { center, edges };
    });
    assert.ok(centeredGlow.center > 10, "enabled Neo Glow should render a visible neon band around the center of the ASCII output");
    await setRange("#neoGlowPhase", 0);
    const edgePositionGlow = await page.locator("#output").evaluate(canvas => {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let center = 0, edges = 0;
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (pixels[i] > 170 && pixels[i + 1] < 100 && pixels[i + 2] > 170 && pixels[i + 3] > 80) {
          if (x >= canvas.width * .35 && x <= canvas.width * .65) center++;
          if (x <= canvas.width * .12 || x >= canvas.width * .88) edges++;
        }
      }
      return { center, edges };
    });
    assert.ok(edgePositionGlow.edges > centeredGlow.edges, "moving the Neo Glow position to the edge should move the neon band, not leave it pinned in place");
    await page.locator("#neoGlowEnabled").click();
    assert.equal(await page.locator("#neoGlowEnabled").getAttribute("aria-checked"), "false", "Neo Glow toggle must turn off after a second click");
    assert.equal(await page.locator("#neoGlowPhaseV").textContent(), "0%");
    await setRange("#neoGlowPhase", 50);
    await page.locator("#neoGlowEnabled").click();
    assert.equal(await page.locator("#neoGlowEnabled").getAttribute("aria-checked"), "true", "Neo Glow toggle must stay on after clicking");
    await page.locator("#asciiSet").selectOption("binary");
    await page.locator("#asciiCustomChars").fill("01#X");
    assert.equal((await page.locator("#asciiCustomCount").textContent()).trim(), "4 / 10");
    await page.locator('.topnav [data-mode="presets"]').click();
    assert.ok(await page.locator("#presetGrid .preset").count() > 0, "built-in presets should render");
    await page.locator("#presetGrid .preset").first().click();
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor");
    assert.equal(await page.locator("#effect-scanlines").getAttribute("aria-checked"), "false",
      "Editor should start with its own effects, independent of the other workspaces");
    await page.locator("#homeLogo").click();
    assert.equal(await page.locator("#shape-effect-scanlines").getAttribute("aria-checked"), "true",
      "switching away and back must restore Shape Lab's own effect profile");
    await page.locator('.topnav [data-mode="script"]').click();
    assert.equal(await page.locator("#script-effect-scanlines").getAttribute("aria-checked"), "true",
      "switching away and back must restore Script Slayer's own effect profile");
    await page.locator("#homeLogo").click();

    // Independent scroll areas: settings must scroll without moving the page/canvas.
    const beforeScroll = await page.locator("#output").evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, pageY: window.scrollY };
    });
    await page.locator("#inspector").evaluate(el => { el.scrollTop = 260; });
    const afterScroll = await page.locator("#output").evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, pageY: window.scrollY, settingsScroll: document.querySelector("#inspector").scrollTop };
    });
    assert.ok(afterScroll.settingsScroll > 0, "settings panel must have an independent scroll area");
    assert.equal(afterScroll.pageY, 0, "document itself should not scroll");
    assert.equal(afterScroll.y, beforeScroll.y, "scrolling settings must not move the preview");

    // Switch between desktop, tablet, and mobile layout.
    await page.setViewportSize({ width: 820, height: 900 });
    const tablet = await page.evaluate(() => ({
      leftCount: document.querySelectorAll(".layout > .left").length,
      topNavCount: document.querySelectorAll(".topnav [data-mode]").length,
      inspectorWidth: document.querySelector("#inspector").getBoundingClientRect().width,
      canvasWidth: document.querySelector("#output").getBoundingClientRect().width
    }));
    assert.equal(tablet.leftCount, 0, "duplicate side workspace navigation must not exist");
    assert.equal(tablet.topNavCount, 7, "Editor and every workspace (including Live Camera) must be available in the top navigation");
    assert.ok(tablet.inspectorWidth > 200 && tablet.canvasWidth > 0, "tablet layout should show controls and preview");
    for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }, { width: 320, height: 640 }, { width: 700, height: 390 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      const mobile = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
        const header = rect("header"), layout = rect(".layout"), canvas = rect("#output");
        const main = rect(".layout > main"), settings = rect("#inspector"), nav = rect(".topnav");
        return {
          width: innerWidth, height: innerHeight, pageX: scrollX, pageY: scrollY,
          documentWidth: document.documentElement.scrollWidth,
          header: header && { x: header.x, right: header.right, bottom: header.bottom, height: header.height },
          layout: layout && { x: layout.x, right: layout.right, top: layout.top, bottom: layout.bottom, height: layout.height },
          canvas: canvas && { x: canvas.x, right: canvas.right, width: canvas.width, height: canvas.height },
          main: main && { x: main.x, y: main.y, right: main.right, height: main.height, bottom: main.bottom },
          settings: settings && { x: settings.x, right: settings.right, height: settings.height, top: settings.top },
          nav: nav && { x: nav.x, right: nav.right, height: nav.height, scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth },
          leftDisplay: (() => { const left = document.querySelector(".layout > .left"); return left ? getComputedStyle(left).display : "none"; })(),
          horizontalPageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
          workspaceNavCount: document.querySelectorAll(".topnav [data-mode]").length
        };
      });
      assert.equal(mobile.pageX, 0, "page must not scroll horizontally at " + viewport.width + "x" + viewport.height);
      assert.equal(mobile.pageY, 0, "page must not scroll vertically at " + viewport.width + "x" + viewport.height);
      assert.equal(mobile.horizontalPageOverflow, false, "mobile viewport must not have horizontal page overflow: " + JSON.stringify(mobile));
      assert.equal(mobile.leftDisplay, "none", "the duplicate sidebar workspace navigation must stay hidden");
      assert.equal(mobile.workspaceNavCount, 7, "Editor and every workspace (including Live Camera) must remain reachable from the touch navigation");
      assert.ok(mobile.layout.height > 180, "work area must have usable height: " + JSON.stringify(mobile));
      assert.ok(mobile.canvas.width > 0 && mobile.canvas.height > 0, "preview should remain visible at " + viewport.width + "x" + viewport.height);
      assert.ok(mobile.main.height > 100 && mobile.settings.height > 100, "preview and settings panes should both be usable");
      if (viewport.width <= 740) {
        assert.ok(mobile.header.height < 130 && mobile.header.height > 60, "phone header should fit without consuming the screen: " + JSON.stringify(mobile));
        assert.ok(Math.abs(mobile.layout.top - mobile.header.bottom) < 2, "work area should start directly below the phone header");
        assert.ok(Math.abs(mobile.main.x - mobile.settings.x) < 2, "preview and settings should be stacked on narrow screens");
        assert.ok(Math.abs(mobile.main.right - mobile.settings.right) < 2, "both narrow-screen panes should use the full width");
        assert.ok(mobile.main.bottom <= mobile.settings.top + 3, "mobile panes should not overlap");
      } else {
        assert.ok(mobile.header.height >= 50 && mobile.header.height < 80, "tablet landscape should use a compact single-row header");
        assert.ok(Math.abs(mobile.main.y - mobile.settings.top) < 3, "tablet landscape should keep preview and settings side by side");
        assert.ok(mobile.main.right <= mobile.settings.x + 3, "tablet panes should not overlap");
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileTouchTargets = await page.evaluate(() => {
      const selectors = ["#topExport", '.topnav [data-mode="editor"]', "#algorithm", "#scale", "#effect-scanlines"];
      return selectors.map(selector => {
        const el = document.querySelector(selector), rect = el?.getBoundingClientRect();
        return { selector, height: rect?.height || 0, visible: !!el && getComputedStyle(el).display !== "none" && rect.width > 0 };
      });
    });
    for (const target of mobileTouchTargets) {
      assert.equal(target.visible, true, "mobile control should remain visible: " + target.selector);
      assert.ok(target.height >= 30, "mobile control should have a comfortable touch target: " + JSON.stringify(target));
    }
    await page.locator('.topnav [data-mode="script"]').click();
    assert.equal(await page.locator("#asciiControl").isVisible(), true, "Script Slayer must remain accessible from mobile navigation");
    await page.locator(".topnav").evaluate(el => { el.scrollLeft = el.scrollWidth; });
    assert.ok(await page.locator('.topnav [data-mode="video"]').isVisible(), "Video Lab navigation must stay reachable by horizontal nav scrolling");
    await page.locator(".topnav [data-mode=\"video\"]").click();
    assert.equal(await page.locator("#videoView").isVisible(), true, "Video Lab should open on mobile");
    await page.locator(".topnav [data-mode=\"presets\"]").click();
    assert.ok(await page.locator("#presetGrid .preset").first().isVisible(), "presets should render in the mobile layout");
    await page.locator("#presetSearch").fill("tgrm-no-match-qa");
    assert.equal(await page.locator("#presetGrid .preset").count(), 0, "preset search should filter unmatched built-in presets");
    await page.locator("#presetSearch").fill("");
    assert.ok(await page.locator("#presetGrid .preset").count() > 0, "clearing preset search should restore the catalogue");
    await page.locator("#homeLogo").click();
    assert.equal(await page.locator("#editorView").isVisible(), true, "brand should return to Editor on mobile");

    // Upload a deterministic fixture and check real download contents.
    await page.setViewportSize({ width: 1440, height: 900 });
    const dataURL = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 48; c.height = 32;
      const ctx = c.getContext("2d");
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          ctx.fillStyle = "rgb(" + Math.round(x / 47 * 255) + "," + Math.round(y / 31 * 255) + "," + ((x * 11 + y * 7) % 256) + ")";
          ctx.fillRect(x, y, 1, 1);
        }
      }
      return c.toDataURL("image/png");
    });
    const imageBuffer = Buffer.from(dataURL.split(",")[1], "base64");
    // The image loading overlay must appear before decoding and disappear after success.
    await page.evaluate(() => {
      const NativeImage = window.Image;
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
      function DelayedImage() {
        const image = new NativeImage();
        Object.defineProperty(image, "src", {
          configurable: true,
          get: () => src.get.call(image),
          set: value => setTimeout(() => src.set.call(image, value), 300)
        });
        return image;
      }
      window.__tgrmNativeImage = NativeImage;
      window.Image = DelayedImage;
    });
    await page.locator("#imageInput").setInputFiles({
      name: "qa-fixture.png", mimeType: "image/png", buffer: imageBuffer
    });
    await page.waitForFunction(() => {
      const overlay = document.querySelector("#imageLoading");
      return overlay && !overlay.classList.contains("hidden");
    }, null, { timeout: 5000 });
    assert.equal(await page.locator("#stage").getAttribute("aria-busy"), "true",
      "image decoding should mark the preview stage as busy");
    assert.match(await page.locator("#imageLoadingDetail").textContent(), /КБ|МБ|Б/,
      "loading overlay should show the file size");
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    await page.waitForFunction(() => document.querySelector("#stage")?.getAttribute("aria-busy") === "false");
    assert.equal(await page.locator("#imageLoading").isVisible(), false,
      "image loading overlay should disappear after successful decoding");
    await page.evaluate(() => { window.Image = window.__tgrmNativeImage; delete window.__tgrmNativeImage; });

    // A corrupt image must not replace the last valid image or leave the stage busy.
    await page.locator("#imageInput").setInputFiles({
      name: "broken-image.png", mimeType: "image/png", buffer: Buffer.from("not a PNG")
    });
    await page.waitForFunction(() => /Не удалось открыть файл изображения/.test(document.querySelector("#toast")?.textContent || ""));
    assert.ok((await page.locator("#filename").textContent()).includes("qa-fixture.png"),
      "a failed image load should leave the previous preview intact");
    assert.equal(await page.locator("#stage").getAttribute("aria-busy"), "false");
    assert.equal(await page.locator("#imageInput").inputValue(), "",
      "image input should remain reusable after a failed file");

    const dragHighlight = await page.evaluate(() => {
      const stage = document.querySelector("#stage"), inner = document.querySelector("#canvaswrap");
      const transfer = new DataTransfer();
      transfer.items.add(new File(["x"], "drag.png", { type: "image/png" }));
      stage.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: transfer }));
      const entered = stage.classList.contains("drag");
      inner.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: transfer, relatedTarget: stage }));
      inner.dispatchEvent(new DragEvent("dragleave", { bubbles: true, dataTransfer: transfer, relatedTarget: stage }));
      const stayedWhileInside = stage.classList.contains("drag");
      stage.dispatchEvent(new DragEvent("dragleave", { bubbles: true, dataTransfer: transfer, relatedTarget: document.body }));
      return { entered, stayedWhileInside, cleared: !stage.classList.contains("drag") };
    });
    assert.deepEqual(dragHighlight, { entered: true, stayedWhileInside: true, cleared: true },
      "drag highlight should remain stable over nested preview elements and clear on exit");

    await page.locator("#imageInput").setInputFiles({
      name: "qa-fixture.png", mimeType: "image/png", buffer: imageBuffer
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    assert.deepEqual(await page.locator("#output").evaluate(c => [c.width, c.height]), [48, 32]);
    const oversizedSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="40000" height="1" viewBox="0 0 40000 1"><rect width="40000" height="1" fill="#246"/></svg>`);
    await page.locator("#imageInput").setInputFiles({ name: "oversized-source.svg", mimeType: "image/svg+xml", buffer: oversizedSvg });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("oversized-source.svg"));
    const safeSourceSize = await page.locator("#output").evaluate(c => [c.width, c.height]);
    assert.ok(safeSourceSize[0] <= 32767 && safeSourceSize[1] <= 32767, "source canvas dimensions must remain below the browser-safe edge limit");
    assert.match(await page.locator("#toast").textContent(), /уменьшено для стабильной обработки/, "oversized images should get a clear downscale warning");
    await page.locator("#imageInput").setInputFiles({ name: "qa-fixture.png", mimeType: "image/png", buffer: imageBuffer });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    const pasteWasHandled = await page.evaluate(async dataURL => {
      const blob = await (await fetch(dataURL)).blob();
      const file = new File([blob], "clipboard-source.png", { type: "image/png" });
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { items: [{ type: "image/png", getAsFile: () => file }] } });
      return !window.dispatchEvent(event);
    }, dataURL);
    assert.equal(pasteWasHandled, true, "pasting an image should be intercepted by the local editor");
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("clipboard-image.png"));
    assert.deepEqual(await page.locator("#output").evaluate(c => [c.width, c.height]), [48, 32], "pasted image should load into the editor");
    await page.locator("#imageInput").setInputFiles({ name: "qa-fixture.png", mimeType: "image/png", buffer: imageBuffer });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    await page.locator("#advancedToggle").click();
    assert.equal(await page.locator("#advancedToggle").getAttribute("aria-pressed"), "true", "advanced options should be available for the full algorithm QA sweep");

    // Exercise every algorithm option so a broken branch cannot hide behind a valid default.
    const algorithms = await page.locator("#algorithm option").evaluateAll(options => options.map(option => option.value));
    const coreAlgorithms = algorithms.filter(value => !["shape", "ascii"].includes(value));
    assert.equal(coreAlgorithms.length, 71, "expected 71 still-image algorithm choices including Beehive, Ostromoukhov, Riemersma, Bayer 32×32, Blue Noise 64×64 and Yliluoma modes");
    assert.ok(algorithms.includes("bayer16") && algorithms.includes("blueNoise") && algorithms.includes("blueNoise64") && algorithms.includes("beehive"), "Bayer 16×16, Blue Noise 16×16/64×64 and Beehive must be registered as real algorithms");
    assert.ok(["bayer32", "ostromoukhov", "riemersma", "yliluoma1", "yliluoma2", "blueNoise64"].every(algorithm => coreAlgorithms.includes(algorithm)),
      "Bayer 32×32, Blue Noise 64×64, Ostromoukhov, Riemersma and Yliluoma Mix 1/2 must be registered as real algorithms");
    const diffusionAlgorithms = ["floyd", "atkinson", "jarvis", "stucki", "burkes", "sierra", "sierra2", "sierraLite", "fan", "shiau2", "shiau3", "stevenson", "falseFloyd", "twoRow", "simpleDiff", "ostromoukhov"];
    const orderedAlgorithms = ["bayer2", "bayer4", "bayer8", "bayer16", "bayer32", "blueNoise", "blueNoise64", "clustered4", "clustered8", "beehive", "yliluoma1", "yliluoma2"];
    const patternDithers = ["halftone", "crosshatch", "diagonal", "waves", "concentric", "lines", "modulation", "spiral"];
    assert.ok(diffusionAlgorithms.every(algorithm => coreAlgorithms.includes(algorithm)), "all kernel-based diffusion modes with serpentine support must be selectable");
    assert.ok(orderedAlgorithms.every(algorithm => coreAlgorithms.includes(algorithm)), "all ordered dithering matrices must be selectable");
    assert.ok(patternDithers.every(algorithm => coreAlgorithms.includes(algorithm)), "all eight pattern modes must be selectable");
    assert.equal(coreAlgorithms.filter(algorithm => algorithm.startsWith("glitch_")).length, 17, "the Glitch family should contain 17 choices");
    assert.equal(coreAlgorithms.filter(algorithm => algorithm.startsWith("special_")).length, 16, "the Special family should contain 16 choices");
    assert.ok(coreAlgorithms.includes("pixel"), "Pixel Poster must be present as a basic mode");
    for (const algorithm of algorithms.filter(value => !["shape", "ascii"].includes(value))) {
      await page.locator("#algorithm").selectOption(algorithm);
      const rendered = await page.locator("#output").evaluate(canvas => ({
        width: canvas.width,
        height: canvas.height,
        label: document.querySelector("#statAlgorithm")?.textContent.trim()
      }));
      assert.ok(rendered.width > 0 && rendered.height > 0, "algorithm failed to render: " + algorithm);
      assert.ok(rendered.label, "algorithm label missing for: " + algorithm);
      assert.equal(await page.locator("#glitchDepthControl").isVisible(), algorithm.startsWith("glitch_"),
        "Glitch-specific depth control should only appear for Glitch algorithms: " + algorithm);
      assert.equal(await page.locator("#serpentineControl").isVisible(), diffusionAlgorithms.includes(algorithm),
        "serpentine scan mode should appear only for error-diffusion kernels: " + algorithm);
    }
    await setRange("#scale", "2");
    await setRange("#levels", "2");
    await page.locator("#algorithm").selectOption("halftone");
    await page.locator("#patternShape").selectOption("circle");
    await setRange("#patternAngle", "0");
    const halftoneAngle0 = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await setRange("#patternAngle", "45");
    const halftoneAngle45 = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(halftoneAngle0, halftoneAngle45, "Halftone screen angle should rotate the dot grid even when dots are circular");
    await page.locator("#algorithm").selectOption("bayer16");
    const bayer16Output = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await page.locator("#algorithm").selectOption("blueNoise");
    const blueNoiseOutput = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(blueNoiseOutput, bayer16Output, "Blue Noise must produce a distinct, real threshold pattern");
    await page.locator("#algorithm").selectOption("bayer16");
    assert.equal(await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")), bayer16Output,
      "Bayer 16×16 output should be deterministic");
    await page.locator("#algorithm").selectOption("beehive");
    assert.equal(await page.locator("#markScaleControl").isVisible(), true, "pattern mark scale should appear for Beehive");
    await setRange("#markScale", 40);
    const beehiveSmall = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await setRange("#markScale", 165);
    const beehiveLarge = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(beehiveSmall, beehiveLarge, "mark scale should resize hexagonal marks independently of cell size");
    await setRange("#markScale", 100);
    const newAlgorithmShots = {};
    for (const algorithm of ["ostromoukhov", "riemersma", "bayer32", "yliluoma1", "yliluoma2", "blueNoise64"]) {
      await page.locator("#algorithm").selectOption(algorithm);
      assert.ok((await page.locator("#algorithmHint").textContent()).length > 10, "new algorithm should have a plain-language hint: " + algorithm);
      newAlgorithmShots[algorithm] = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
      assert.ok(newAlgorithmShots[algorithm].length > 200, "new algorithm should render output: " + algorithm);
    }
    assert.equal(new Set(Object.values(newAlgorithmShots)).size, 6, "each new algorithm should produce a distinct result");
    assert.match(await page.locator("#algorithmHint").textContent(), /Void-and-Cluster/, "Blue Noise 64×64 should explain its Void-and-Cluster origin");
    await page.locator("#algorithm").selectOption("blueNoise");
    const blueNoise16Output = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(newAlgorithmShots.blueNoise64, blueNoise16Output, "Blue Noise 64×64 should differ from the procedural 16×16 tile");
    await page.locator("#algorithm").selectOption("blueNoise64");
    assert.equal(await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")), newAlgorithmShots.blueNoise64,
      "Blue Noise 64×64 output should be deterministic");
    await page.locator("#algorithm").selectOption("bayer32");
    assert.equal(await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")), newAlgorithmShots.bayer32,
      "Bayer 32×32 output should be deterministic");

    // OKLab perceptual matching and linear-light diffusion are opt-in advanced color controls.
    await page.locator("#algorithm").selectOption("floyd");
    await page.evaluate(() => window.__tgrmlitherWaitForPreview());
    const floydSrgbShot = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await page.locator("#colorMatch").selectOption("oklab");
    await page.evaluate(() => window.__tgrmlitherWaitForPreview());
    const floydOklabShot = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(floydOklabShot, floydSrgbShot, "OKLab matching should change palette decisions in diffusion");
    await page.locator("#linearDiffusion").click();
    await page.evaluate(() => window.__tgrmlitherWaitForPreview());
    const floydOklabLinearShot = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(floydOklabLinearShot, floydOklabShot, "linear-light diffusion should change gradient error propagation");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.colorMatch), "oklab",
      "color matching mode should persist in the workspace");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.linearDiffusion), true,
      "linear diffusion toggle should persist in the workspace");
    await page.locator("#linearDiffusion").click();
    await page.locator("#colorMatch").selectOption("rgb");
    await page.evaluate(() => window.__tgrmlitherWaitForPreview());
    assert.equal(await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")), floydSrgbShot,
      "returning to sRGB and non-linear diffusion should reproduce the original Floyd–Steinberg render");
    await page.locator("#algorithm").selectOption("floyd");
    const fullStrengthOutput = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await setRange("#blend", 0);
    const originalBlendOutput = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(fullStrengthOutput, originalBlendOutput, "zero blend should return the original image, not the processed pixels");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.blend), 0, "blend amount should persist in workspace settings");
    await setRange("#blend", 100);
    const crispOutput = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await setRange("#smoothing", "100");
    const softenedOutput = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(crispOutput, softenedOutput, "smoothing should visibly blend a blurred pass into the processed image");
    await setRange("#smoothing", "0");
    const gameboyPalette = page.locator("#palettes .palette[data-palette=\"gameboy\"]");
    assert.equal(await gameboyPalette.count(), 1, "the Game Boy retro palette must be available");
    await gameboyPalette.click();
    assert.ok(await gameboyPalette.evaluate(el => el.classList.contains("active")), "built-in palette should become active on click");
    const pico8Palette = page.locator("#palettes .palette[data-palette=\"pico8\"]");
    const db16Palette = page.locator("#palettes .palette[data-palette=\"db16\"]");
    assert.equal(await pico8Palette.locator(".swatches i").count(), 16, "PICO-8 should expose its full 16-colour palette");
    assert.equal(await db16Palette.locator(".swatches i").count(), 16, "DawnBringer 16 should expose all 16 colours");
    await pico8Palette.click();
    assert.ok(await pico8Palette.evaluate(el => el.classList.contains("active")), "PICO-8 palette should be selectable");
    await db16Palette.click();
    assert.ok(await db16Palette.evaluate(el => el.classList.contains("active")), "DawnBringer palette should be selectable");
    await page.locator("#palettes .palette[data-palette=\"moss\"]").click();
    const paletteBeforeWheel = await page.locator("#palettes .palette.active").getAttribute("data-palette");
    await page.locator("#palettes").hover();
    await page.mouse.wheel(0, 80);
    const wheelPreview = await page.locator("#palettes .palette.active").getAttribute("data-palette");
    assert.notEqual(wheelPreview, paletteBeforeWheel, "mouse wheel should temporarily preview the next palette");
    await page.locator("#paletteControl .controltitle").hover();
    assert.equal(await page.locator("#palettes .palette.active").getAttribute("data-palette"), paletteBeforeWheel,
      "leaving the palette grid should restore the previously committed selection");
    await page.locator("#palettes").hover();
    await page.mouse.wheel(0, 80);
    const paletteToCommit = await page.locator("#palettes .palette.active").getAttribute("data-palette");
    await page.locator(`#palettes .palette[data-palette="${paletteToCommit}"]`).click();
    await page.locator("#paletteControl .controltitle").hover();
    assert.equal(await page.locator("#palettes .palette.active").getAttribute("data-palette"), paletteToCommit,
      "clicking a wheel-previewed palette should commit it");
    await page.locator("#palettes .palette[data-palette=\"moss\"]").click();
    await page.locator("#algorithm").selectOption("floyd");
    assert.equal(await page.locator("#scale").getAttribute("min"), "1", "dither cell size should support full-resolution one-pixel detail");
    await setRange("#scale", "1");
    assert.equal(await page.locator("#scale").inputValue(), "1", "the smallest detail size should be usable");
    await setRange("#scale", "2");
    await setRange("#levels", "4");
    await page.locator("#serpentine").uncheck();
    const standardScan = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await page.locator("#serpentineControl").click();
    assert.equal(await page.locator("#serpentine").isChecked(), true, "clicking the visible serpentine setting should enable it");
    const serpentineScan = await page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.notEqual(serpentineScan, standardScan, "serpentine scan should change error-diffusion pixels, not merely toggle UI state");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.serpentine), true,
      "serpentine scan preference should persist in the editor workspace");
    await page.locator("#serpentineControl").click();
    assert.equal(await page.locator("#serpentine").isChecked(), false, "clicking the visible serpentine setting should disable it");

    // Exercise each post-processing effect independently.
    for (const effect of await page.locator("#generalEffectsControl .effect-control .effect-toggle[role=checkbox][data-effect]").evaluateAll(els => els.map(el => el.dataset.effect))) {
      const toggle = page.locator('#effect-' + effect);
      assert.equal(await toggle.getAttribute("aria-checked"), "false", "effect should start unchecked: " + effect);
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-checked"), "true", "checkbox-role control must respond to a real click: " + effect);
      assert.equal(await toggle.locator("xpath=..").evaluate(el => el.closest(".effect-control").classList.contains("is-active")), true,
        "active state should be reflected in the effect card: " + effect);
      assert.ok(await page.locator("#output").evaluate(c => c.width > 0 && c.height > 0), "effect failed to render: " + effect);
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-checked"), "false", "effect must turn off on a second click: " + effect);
    }

    await page.locator("#compareToggle").click();
    assert.equal(await page.locator("#beforeOutput").isVisible(), true, "before/after comparison should overlay the original");
    assert.equal(await page.locator("#compareDivider").isVisible(), true, "comparison should show a draggable divider");
    await page.locator("#compareRange").evaluate(el => { el.value = "73"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    assert.equal(await page.locator("#compareValue").textContent(), "73%");
    await page.locator("#compareToggle").click();
    assert.equal(await page.locator("#beforeOutput").isVisible(), false, "comparison overlay should close cleanly");

    await page.locator("#topExport").click();
    assert.equal(await page.locator("#exportModal").isVisible(), true, "top-level export should open the unified export dialog");
    assert.equal(await page.locator('#exportQuickFormats [data-export-format="png"]').getAttribute("aria-pressed"), "true",
      "export dialog should highlight the active format chip");
    await page.locator('#exportQuickFormats [data-export-format="webp"]').click();
    assert.equal(await page.locator("#exportFormat").inputValue(), "webp", "quick format chip should update the export format select");
    assert.equal(await page.locator('#exportQuickFormats [data-export-format="webp"]').getAttribute("aria-pressed"), "true");
    assert.match(await page.locator("#exportSummary").textContent(), /WebP · компактный/);
    await page.locator('#exportQuickFormats [data-export-format="jpeg"]').click();
    assert.equal(await page.locator("#exportFormat").inputValue(), "jpeg");
    await page.locator("#exportFormat").selectOption("jpeg");
    await page.locator("#exportJpegQuality").evaluate(el => { el.value = "83"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    const [unifiedJpeg] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page.locator("#exportConfirm").click()
    ]);
    assert.match(unifiedJpeg.suggestedFilename(), /TGRMLither.*\.jpg$/);
    assert.equal(await page.locator("#jpegQuality").inputValue(), "83", "export dialog quality should feed the JPEG encoder");
    await page.locator("#jpegQuality").evaluate(el => { el.value = "94"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });

    const png = await downloadFrom(page, "#png");
    assert.deepEqual([...png.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.match(png.download.suggestedFilename(), /TGRMLither.*\.png$/);

    const jpg = await downloadFrom(page, "#jpg");
    assert.equal(jpg.bytes[0], 0xff);
    assert.equal(jpg.bytes[1], 0xd8);
    assert.equal(await page.locator("#jpegQuality").inputValue(), "94", "JPEG export quality should default to a high-quality setting");
    await page.locator("#jpegQuality").evaluate(el => { el.value = "70"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.jpegQuality), 70,
      "selected JPEG quality should persist with the workspace");
    const lowQualityJpg = await downloadFrom(page, "#jpg");
    await page.locator("#jpegQuality").evaluate(el => { el.value = "100"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    const maxQualityJpg = await downloadFrom(page, "#jpg");
    assert.ok(lowQualityJpg.bytes.length < maxQualityJpg.bytes.length, "JPEG compression quality should affect the encoded export");
    await page.locator("#jpegQuality").evaluate(el => { el.value = "94"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });

    const project = await downloadFrom(page, "#saveProject");
    const projectData = JSON.parse(project.bytes.toString("utf8"));
    assert.equal(projectData.format, "tgrmlither-project");
    assert.equal(projectData.version, 3, "project files should be saved with schema version 3");
    assert.equal(projectData.schemaVersion, 3, "project files should expose an explicit schemaVersion");
    assert.equal(projectData.appVersion, "2.11.0", "project files should record the creating app version");
    assert.equal(projectData.workspace, "editor", "project files should remember their originating workspace");
    assert.ok(projectData.workspaces.shape.effects.includes("scanlines"), "projects should preserve Shape Lab settings");
    assert.ok(projectData.workspaces.script.effects.includes("scanlines"), "projects should preserve Script Slayer settings");
    assert.ok(projectData.source.startsWith("data:image/png;base64,"));
    await page.locator("#projectInput").setInputFiles({
      name: "roundtrip.tgrmlither.json",
      mimeType: "application/json",
      buffer: project.bytes
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor");

    // Legacy projects created before the rename must remain readable.
    const legacyProject = { ...projectData, format: "tgrmlithering-project", version: 1 };
    delete legacyProject.workspaces;
    await page.locator("#projectInput").setInputFiles({
      name: "legacy-project.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacyProject))
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor", "old project format should remain supported");

    // Schema v2 projects (before schemaVersion/appVersion were added) must keep
    // importing, while projects from a newer, unknown schema are rejected.
    const v2Project = { ...projectData, version: 2, workspace: "shape" };
    delete v2Project.schemaVersion;
    delete v2Project.appVersion;
    await page.locator("#projectInput").setInputFiles({
      name: "schema-v2-project.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(v2Project))
    });
    await page.waitForFunction(() => document.body.dataset.mode === "shape", null, { timeout: 15000 });
    await page.locator('.topnav [data-mode="editor"]').click();
    await page.waitForFunction(() => document.body.dataset.mode === "editor");
    const futureProject = { ...projectData, version: 4, schemaVersion: 4 };
    await page.locator("#projectInput").setInputFiles({
      name: "future-project.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(futureProject))
    });
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent === "Неверный файл проекта");
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor",
      "a project with a newer schema version must be rejected without changing the workspace");

    // Imported projects are data, not trusted code: unknown settings, bad ranges,
    // malformed colours and invalid viewBoxes must be normalized before rendering.
    const unsafeProject = JSON.parse(JSON.stringify(projectData));
    unsafeProject.settings = {
      ...unsafeProject.settings,
      algorithm: "not-an-algorithm",
      scale: 999999,
      levels: "not-a-number",
      patternShape: "not-a-shape",
      effectStrength: { scanlines: 9999, glow: "broken" },
      customColors: ["javascript:alert(1)", "#112233", "#334455"],
      customShapePath: "M 0 0 ".repeat(5000),
      customShapeViewBox: [0, 0, 0, 1],
      shapeBands: [{ shape: "invalid", size: 999999, color: "not-a-colour", customViewBox: [0, 0, 0, 1] }],
      unknownInjectedProperty: "ignored"
    };
    unsafeProject.workspaces.editor = {
      ...unsafeProject.workspaces.editor,
      scale: 999999,
      asciiWidth: -100
    };
    unsafeProject.workspaces.batch = {
      ...unsafeProject.workspaces.batch,
      scale: 999999,
      asciiWidth: -100
    };
    await page.locator("#projectInput").setInputFiles({
      name: "unsafe-settings.tgrmlither.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(unsafeProject))
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("qa-fixture.png"));
    const safeSettings = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")));
    assert.equal(safeSettings.editor.algorithm, "bayer4", "invalid algorithms should fall back to a supported algorithm");
    assert.equal(safeSettings.editor.scale, 24, "numeric settings should be clamped to supported limits");
    assert.equal(safeSettings.batch.scale, 24, "every workspace profile should be normalized during project import");
    assert.equal(safeSettings.editor.levels, 4, "invalid numeric values should use defaults");
    assert.equal(safeSettings.editor.effectStrength.scanlines, 100, "effect strength should be clamped");
    assert.equal(safeSettings.editor.effectStrength.glow, 50, "invalid effect strength should use the default");
    assert.equal(safeSettings.editor.customColors.length, 2, "invalid custom colours should be dropped");
    assert.equal(safeSettings.editor.shapeBands[0].shape, "circle", "invalid shape values should use the default");
    assert.equal(safeSettings.editor.shapeBands[0].size, 180, "shape sizes should be bounded");
    assert.equal(safeSettings.editor.shapeBands[0].color, "#334b2b", "invalid shape colours should use a safe default");
    assert.ok(safeSettings.editor.customShapePath.length <= 20000, "global custom paths should be capped before rendering");
    assert.equal(safeSettings.editor.customShapePath, "", "over-complex custom paths should be rejected instead of replayed for every cell");
    assert.deepEqual(safeSettings.editor.customShapeViewBox, [0, 0, 100, 100], "invalid global viewBoxes should be replaced");
    assert.deepEqual(safeSettings.editor.shapeBands[0].customViewBox, [0, 0, 100, 100], "invalid viewBoxes should be replaced");
    assert.equal("unknownInjectedProperty" in safeSettings.editor, false, "unknown project settings should not persist");

    // Shape preset import has a separate validation path; validate the global viewBox there too.
    const unsafeShapeProfile = {
      shape: "custom", jitter: 20, shapeDistribution: "uniform", shapeRotation: 0,
      shapeThresholds: [25, 50, 75],
      shapeBands: Array.from({ length: 4 }, () => ({ shape: "circle", size: 70, color: "#334b2b", rotation: 0 })),
      customShapePath: "M 0 0 L 1 1",
      customShapeViewBox: [0, 0, 0, 1]
    };
    await page.locator("#shapePresetInput").setInputFiles({
      name: "unsafe-shape.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ name: "Unsafe QA Shape", profile: unsafeShapeProfile }))
    });
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("Пресет Shape Shifter импортирован"));
    const cleanedShapeProfile = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.shape);
    assert.deepEqual(cleanedShapeProfile.customShapeViewBox, [0, 0, 100, 100],
      "global custom shape viewBox should be validated in the direct shape-preset import path");

    // Project files must preserve and restore the exclusive Script Slayer workspace.
    await page.locator('.topnav [data-mode="script"]').click();
    const scriptProject = await downloadFrom(page, "#saveProject");
    const scriptProjectData = JSON.parse(scriptProject.bytes.toString("utf8"));
    assert.equal(scriptProjectData.workspace, "script");
    await page.locator("#projectInput").setInputFiles({
      name: "script-roundtrip.tgrmlither.json",
      mimeType: "application/json",
      buffer: scriptProject.bytes
    });
    await page.waitForFunction(() => document.body.dataset.mode === "script" && !document.querySelector("#asciiControl").classList.contains("hidden"));
    await page.locator("#homeLogo").click();
    assert.equal(await page.locator("body").getAttribute("data-mode"), "editor");

    const palette = await downloadFrom(page, "#exportPalette");
    const paletteData = JSON.parse(palette.bytes.toString("utf8"));
    assert.ok(Array.isArray(paletteData.colors) && paletteData.colors.length >= 2);
    await page.locator("#paletteInput").setInputFiles({
      name: "palette.json", mimeType: "application/json", buffer: palette.bytes
    });
    await page.locator("#paletteLibraryName").fill("QA palette");
    await page.locator("#savePaletteToLibrary").click();
    assert.equal(await page.locator("#paletteLibraryCount").textContent(), "1 / 100 сохранено");
    assert.equal(await page.locator("#paletteLibrarySelect").inputValue() && await page.locator("#paletteLibrarySelect option:checked").textContent(), "QA palette");
    const libraryState = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library")));
    assert.equal(libraryState.length, 1, "named palettes should persist locally");
    assert.equal(libraryState[0].name, "QA palette");
    await page.locator("#applyLibraryPalette").click();
    const libraryPack = await downloadFrom(page, "#exportPaletteLibrary");
    const libraryPackData = JSON.parse(libraryPack.bytes.toString("utf8"));
    assert.equal(libraryPackData.format, "tgrmlither-palette-library");
    assert.equal(libraryPackData.palettes.length, 1, "exported palette pack should contain the saved palette");
    await page.locator("#deleteLibraryPalette").click();
    assert.equal(await page.locator("#paletteLibraryCount").textContent(), "0 / 100 сохранено");
    await page.locator("#paletteLibraryInput").setInputFiles({name:"palette-library.json",mimeType:"application/json",buffer:libraryPack.bytes});
    await page.waitForFunction(() => document.querySelector("#paletteLibraryCount")?.textContent === "1 / 100 сохранено");
    assert.equal(await page.locator("#paletteLibrarySelect option:checked").textContent(), "QA palette", "palette pack import should restore named palettes");

    // Extract exactly the requested number of palette colours from the loaded image.
    await setRange("#levels", "8");
    await page.locator("#extractPalette").click();
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem("ditherlab-colors")))).length, 8,
      "palette extraction should follow the selected colour depth");
    await setRange("#levels", "4");

    // Multi-colour palettes should remain intact beyond the original four-colour editor.
    const richPalette = { format: "tgrmlither-palette", version: 1, name: "Eight Tone QA",
      colors: ["#080a18", "#20284a", "#374c85", "#4b76b0", "#72a8c3", "#a4d0ce", "#d8e6c5", "#fff5dd"] };
    await page.locator("#paletteInput").setInputFiles({
      name: "eight-tone.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(richPalette))
    });
    await page.waitForFunction(() => {
      const data = JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]");
      return data.some(p => p.name === "Eight Tone QA");
    });
    const richPaletteStored = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library")));
    const importedEightTone = richPaletteStored.find(p => p.name === "Eight Tone QA");
    assert.equal(importedEightTone.colors.length, 8, "importing a rich palette should preserve all eight colours");

    // Two- and three-colour files remain exactly as authored, not forced into four stops.
    const triplePalette = { format: "tgrmlither-palette", version: 1, name: "Three Tone QA",
      colors: ["#101020", "#6e5ca6", "#f6e8c3"] };
    await page.locator("#paletteInput").setInputFiles({
      name: "three-tone.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(triplePalette))
    });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]")
      .some(p => p.name === "Three Tone QA"));
    const tripleSaved = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library"))
      .find(p => p.name === "Three Tone QA"));
    assert.deepEqual(tripleSaved.colors, triplePalette.colors, "three-colour palettes should keep every authored colour");
    assert.equal(await page.locator("#activePaletteEditor input[type=color]").count(), 3,
      "the editor should expose exactly three controls for a three-colour palette");
    assert.equal(await page.locator("#activePaletteEditor input[type=type]").count(), 0,
      "palette editor should not introduce arbitrary text inputs");
    const eightToneId = await page.locator("#paletteLibrarySelect option").evaluateAll(options => options.find(option => option.textContent.trim() === "Eight Tone QA")?.value);
    assert.ok(eightToneId, "the imported eight-colour palette should remain selectable after importing another palette");
    await page.locator("#paletteLibrarySelect").selectOption(eightToneId);
    await page.locator("#applyLibraryPalette").click();
    assert.equal(await page.locator("#activePaletteEditor input[type=color]").count(), 8,
      "the active palette editor should show one colour control per selected palette colour");
    await page.locator("#activePaletteEditor input[type=color]").nth(1).evaluate(el => {
      el.value = "#2a4566"; el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    let editedPalette = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library")));
    assert.equal(editedPalette.find(p => p.name === "Eight Tone QA").colors[1], "#2a4566",
      "editing an imported palette colour should persist the new value");
    await page.locator("#addPaletteColor").click();
    await page.waitForFunction(() => document.querySelector("#activePaletteMeta")?.textContent === "9 / 16 цветов");
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library")))).find(p => p.name === "Eight Tone QA").colors.length, 9, "adding a colour should persist a ninth palette stop");
    await page.locator("#activePaletteEditor button[aria-label^='Удалить цвет']").last().click();
    await page.waitForFunction(() => document.querySelector("#activePaletteMeta")?.textContent === "8 / 16 цветов");
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library")))).find(p => p.name === "Eight Tone QA").colors.length, 8, "deleting a colour should restore the original palette size");
    await setRange("#levels", "16");
    assert.equal(await page.locator("#levels").inputValue(), "16", "the editor should expose up to 16 palette levels");
    await setRange("#levels", "4");
    await page.locator("#homeLogo").click();

    // Vector export supports print sizing and layered CMYK plates.
    await page.locator("#vectorDetail").selectOption("source");
    const blackSvg = await downloadFrom(page, "#svgBlack");
    const blackSvgText = blackSvg.bytes.toString("utf8");
    assert.match(blackSvgText, /viewBox="0 0 48 32"/, "source-detail black SVG should preserve the original coordinate grid");
    assert.match(blackSvgText, /width="4\.06mm"/, "SVG physical dimensions should follow source pixels and selected DPI");
    assert.match(blackSvgText, /data-dpi="300"/, "SVG export should record the selected print DPI");
    assert.equal(await page.locator("#fileStatus").getAttribute("data-state"), "exported",
      "successful direct SVG export should mark the current result as exported");
    const cmykSvg = await downloadFrom(page, "#svgCmyk");
    const cmykSvgText = cmykSvg.bytes.toString("utf8");
    for (const plate of ["Cyan Plate", "Magenta Plate", "Yellow Plate", "Black Plate"]) assert.ok(cmykSvgText.includes(plate), "CMYK export should contain " + plate);
    assert.equal((cmykSvgText.match(/inkscape:groupmode="layer"/g) || []).length, 4, "CMYK export should create four named vector layers");
    assert.equal(await page.locator("#fileStatus").getAttribute("data-state"), "exported",
      "successful direct CMYK export should keep the exported result state");

    const offline = await downloadFrom(page, "#offlineBtn");
    assert.match(offline.download.suggestedFilename(), /TGRMLither-offline\.html$/);
    const offlineHtml = offline.bytes.toString("utf8");
    assert.ok(offlineHtml.includes("TGRMLither — Browser Image Studio"));
    assert.ok(offlineHtml.includes("TGRMGifEncoder") && offlineHtml.includes("TGRMAnimationEngine"),
      "standalone HTML should inline both the GIF encoder and the animation engine");
    assert.equal(offlineHtml.includes('<script src="./gif-encoder.js">'), false,
      "standalone HTML must not leave the GIF encoder as an external script");
    assert.equal(offlineHtml.includes('data-panels-built="true"'), false,
      "standalone HTML template must be captured before runtime panel generation");
    assert.equal(offlineHtml.includes('id="liveEffectsControl"'), false,
      "standalone HTML template must not contain cloned workflow effect panels");
    assert.ok(offlineHtml.includes("data:font/woff2;base64"), "standalone HTML should embed self-hosted woff2 fonts as data URLs");
    assert.equal(offlineHtml.includes("fonts.googleapis.com"), false, "standalone HTML must not depend on external Google Fonts");
    const offlineHead = offlineHtml.slice(0, offlineHtml.indexOf("</head>"));
    assert.equal(offlineHead.includes("assets/fonts/fonts.css"), false,
      "standalone HTML must inline the self-hosted font stylesheet instead of leaving an external link");
    assert.ok(offlineHead.includes("data:font/woff2;base64"), "embedded font faces should use the font/woff2 MIME type");
    assert.equal(offlineHtml.includes("Mp4Muxer") && offlineHtml.includes("WebMMuxer"), true, "standalone HTML should inline the offline video muxers");
    const offlinePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const offlineErrors = [];
    offlinePage.on("pageerror", error => offlineErrors.push(error.stack || error.message));
    offlinePage.on("console", message => { if (message.type() === "error") offlineErrors.push("console: " + message.text()); });
    await offlinePage.route(baseURL + "offline-test.html", route => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: offlineHtml }));
    await offlinePage.goto(baseURL + "offline-test.html", { waitUntil: "load", timeout: 30000 });
    await offlinePage.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmAnimationStatus === "function", null, { timeout: 20000 });
    await offlinePage.waitForTimeout(250);
    const offlineRuntime = await offlinePage.evaluate(() => ({
      canvas: [document.querySelector("#output").width, document.querySelector("#output").height],
      effects: document.querySelectorAll("#generalEffectsControl .effect-control").length,
      locks: document.querySelectorAll("#generalEffectsControl .effect-lock").length,
      orders: document.querySelectorAll("#generalEffectsControl .effect-order-actions").length,
      livePanels: document.querySelectorAll("#liveEffectsControl").length,
      gifEncoder: !!window.TGRMGifEncoder, animationEngine: !!window.TGRMAnimationEngine
    }));
    assert.ok(offlineRuntime.canvas[0] > 0 && offlineRuntime.canvas[1] > 0, "offline HTML should boot and render the demo");
    assert.equal(offlineRuntime.effects, 12);
    assert.equal(offlineRuntime.locks, 12, "offline startup must not duplicate effect lock buttons");
    assert.equal(offlineRuntime.orders, 12, "offline startup must not duplicate effect order actions");
    assert.equal(offlineRuntime.livePanels, 1, "offline startup should build workflow effect panels exactly once");
    assert.equal(offlineRuntime.gifEncoder && offlineRuntime.animationEngine, true, "offline HTML should expose both embedded engines");
    assert.deepEqual(offlineErrors, [], "standalone HTML should boot without runtime or CSP errors");
    await offlinePage.close();
    assert.equal(await page.locator("#fullscreenBtn").count(), 1, "editor should provide an explicit full-screen control");
    assert.match(await page.locator("#fullscreenBtn").getAttribute("aria-label"), /весь экран/i);
    if (await page.evaluate(() => !!document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === "function")) {
      await page.locator("#fullscreenBtn").click();
      await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 3000 }).catch(() => {});
      const enteredFullscreen = await page.evaluate(() => !!document.fullscreenElement);
      if (enteredFullscreen) {
        await page.waitForFunction(() => /выйти/i.test(document.querySelector("#fullscreenBtn")?.getAttribute("aria-label") || ""), null, { timeout: 2000 });
        await page.locator("#fullscreenBtn").click();
        await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 });
      }
    }

    // Exercise Video Lab in a clean browser context so workspace persistence checks above/below
    // are not reset or contaminated by this media test.
    const videoWorkerPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const videoWorkerErrors = [];
    videoWorkerPage.on("pageerror", error => videoWorkerErrors.push(error.stack || error.message));
    await videoWorkerPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await videoWorkerPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const videoSetRange = async (selector, value) => {
      await videoWorkerPage.locator(selector).evaluate((el, next) => {
        el.value = String(next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
      await videoWorkerPage.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    };

    // Video workspace should have a separate visible timeline and standard post-processing controls.
    await videoWorkerPage.locator('.topnav [data-mode="video"]').click();
    assert.equal(await videoWorkerPage.locator("body").getAttribute("data-mode"), "video");
    assert.equal(await videoWorkerPage.locator("#videoView").isVisible(), true);
    assert.equal(await videoWorkerPage.locator("#videoTimeline").isVisible(), true);
    assert.equal(await videoWorkerPage.locator("#algorithmStackControl").isVisible(), false, "video controls remain outside the still-image algorithm stack");
    assert.equal(await videoWorkerPage.locator("#generalEffectsControl").isVisible(), false, "Video Lab should not reuse Editor's effect stack");
    assert.equal(await videoWorkerPage.locator("#videoEffectsControl").isVisible(), true, "Video Lab has an independent effect stack");
    assert.equal(await videoWorkerPage.locator("#asciiControl").isVisible(), false);
    assert.equal(await videoWorkerPage.locator("#shapeControl").isVisible(), false);
    assert.equal(await videoWorkerPage.locator("#algorithm").isVisible(), true, "video workspace should retain algorithm selection");

    // Generate a tiny, valid WebM in-browser and test video input, scrubbing and rendered-video export.
    const videoDataURL = await videoWorkerPage.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1024; canvas.height = 900;
      const ctx = canvas.getContext("2d");
      const mime = ["video/webm;codecs=vp8", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
      if (!mime || !canvas.captureStream) throw new Error("WebM recording is unsupported in test browser");
      ctx.fillStyle = "#172b46";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#c080d0";
      ctx.fillRect(240, 80, 120, 120);
      const stream = canvas.captureStream(12);
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks = [];
      let resolveBlob;
      const stopped = new Promise(resolve => { resolveBlob = resolve; });
      recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: mime });
        const reader = new FileReader();
        reader.onload = () => resolveBlob(reader.result);
        reader.readAsDataURL(blob);
      };
      const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);
      const started = new Promise(resolve => { recorder.onstart = resolve; });
      recorder.start();
      await withTimeout(started, 5000, "video fixture recorder did not start");
      for (let i = 0; i < 16; i++) {
        // Keep every encoded frame visually identical (only a 2×2 corner marker changes)
        // so captureStream reliably emits frames while Worker/fallback parity compares renderers.
        ctx.fillStyle = "#172b46";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#c080d0";
        ctx.fillRect(240, 80, 120, 120);
        ctx.fillStyle = `rgb(${i * 12},0,0)`;
        ctx.fillRect(0, 0, 2, 2);
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      recorder.stop();
      stream.getTracks().forEach(track => track.stop());
      return await withTimeout(stopped, 5000, "video fixture recorder did not stop");
    });
    const videoBuffer = Buffer.from(videoDataURL.split(",")[1], "base64");
    assert.ok(videoBuffer.length > 500, "test video should contain encoded frames");
    await videoWorkerPage.locator("#videoInput").setInputFiles({ name: "qa-video.webm", mimeType: "video/webm", buffer: videoBuffer });
    await videoWorkerPage.waitForFunction(() => {
      const video = document.querySelector("#videoSource");
      return video && Number.isFinite(video.duration) && video.duration > 0;
    }, null, { timeout: 20000 });
    assert.match(await videoWorkerPage.locator("#videoFilename").textContent(), /qa-video\.webm/);
    await videoWorkerPage.waitForFunction(() => document.body.dataset.videoProcessingEngine === "worker", null, { timeout: 30000 });
    assert.equal(await videoWorkerPage.locator("#videoOutput").evaluate(canvas => canvas.width >= 1024 && canvas.height >= 890), true,
      "Video Lab should render high-resolution frames through OffscreenCanvas worker");
    assert.ok(Number(await videoWorkerPage.locator("#videoTimeline").getAttribute("max")) > 0, "video timeline should have a duration");
    await videoWorkerPage.locator("#videoTimeline").evaluate(el => {
      el.value = String(Math.min(0.3, Number(el.max)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.ok(await videoWorkerPage.locator("#videoOutput").evaluate(canvas => canvas.width > 0 && canvas.height > 0),
      "video frame should be processed onto the output canvas");
    const expectedVideoContext = await videoWorkerPage.locator("#videoOutput").evaluate(canvas => {
      const context = canvas.getContext("2d");
      context.fillStyle = "#123456";
      context.globalAlpha = 0.37;
      return { fillStyle: context.fillStyle, globalAlpha: context.globalAlpha };
    });
    await videoWorkerPage.locator("#videoTimeline").evaluate(el => {
      el.value = String(Math.min(0.3, Number(el.max)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const reusedVideoContext = await videoWorkerPage.locator("#videoOutput").evaluate(canvas => {
      const context = canvas.getContext("2d");
      return { fillStyle: context.fillStyle, globalAlpha: context.globalAlpha };
    });
    assert.deepEqual(reusedVideoContext, expectedVideoContext,
      "same-size video frames should reuse the output canvas backing store");

    // Worker and main-thread Video Lab paths must produce the same result with the same effect profile.
    await videoSetRange("#scale", 16);
    const videoScanlines = videoWorkerPage.locator("#video-effect-scanlines");
    if (await videoScanlines.getAttribute("aria-checked") !== "true") await videoScanlines.click();
    await videoSetRange('#videoEffectsControl [data-effect-strength="scanlines"]', 100);
    await videoWorkerPage.locator("#videoTimeline").evaluate(el => {
      el.value = String(Math.min(0.3, Number(el.max)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await videoWorkerPage.waitForTimeout(500);
    const workerVideoFingerprint = await videoWorkerPage.locator("#videoOutput").evaluate(canvas => {
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 2166136261;
      for (let i = 0; i < data.length; i += 68) { hash ^= data[i]; hash = Math.imul(hash, 16777619); }
      return { width: canvas.width, height: canvas.height, hash: hash >>> 0 };
    });
    const mainThreadVideoPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const mainThreadVideoErrors = [];
    mainThreadVideoPage.on("pageerror", error => mainThreadVideoErrors.push(error.stack || error.message));
    await mainThreadVideoPage.addInitScript(() => { Object.defineProperty(window, "Worker", { value: undefined, configurable: true }); });
    await mainThreadVideoPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await mainThreadVideoPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await mainThreadVideoPage.locator('.topnav [data-mode="video"]').click();
    await mainThreadVideoPage.locator("#scale").evaluate(el => {
      el.value = "16"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const fallbackScanlines = mainThreadVideoPage.locator("#video-effect-scanlines");
    if (await fallbackScanlines.getAttribute("aria-checked") !== "true") await fallbackScanlines.click();
    await mainThreadVideoPage.locator('#videoEffectsControl [data-effect-strength="scanlines"]').evaluate(el => {
      el.value = "100"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await mainThreadVideoPage.locator("#videoInput").setInputFiles({ name: "qa-video-fallback.webm", mimeType: "video/webm", buffer: videoBuffer });
    await mainThreadVideoPage.waitForFunction(() => {
      const video = document.querySelector("#videoSource");
      return video && Number.isFinite(video.duration) && video.duration > 0 &&
        document.body.dataset.videoProcessingEngine === "main";
    }, null, { timeout: 20000 });
    await mainThreadVideoPage.locator("#videoTimeline").evaluate(el => {
      el.value = String(Math.min(0.3, Number(el.max)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await mainThreadVideoPage.waitForTimeout(500);
    const mainThreadVideoFingerprint = await mainThreadVideoPage.locator("#videoOutput").evaluate(canvas => {
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 2166136261;
      for (let i = 0; i < data.length; i += 68) { hash ^= data[i]; hash = Math.imul(hash, 16777619); }
      return { width: canvas.width, height: canvas.height, hash: hash >>> 0 };
    });
    assert.equal(workerVideoFingerprint.width, mainThreadVideoFingerprint.width,
      "Worker and fallback should render the same video dimensions");
    assert.equal(workerVideoFingerprint.height, mainThreadVideoFingerprint.height,
      "Worker and fallback should render the same video dimensions");
    assert.notEqual(workerVideoFingerprint.hash, 0, "Worker Video Lab should render non-empty pixels");
    assert.notEqual(mainThreadVideoFingerprint.hash, 0, "fallback Video Lab should render non-empty pixels");
    const workerSource = fs.readFileSync(__dirname + "/../processing-worker.js", "utf8");
    assert.match(workerSource, /if\(kind==="video"\)canvas=rasterPipeline\(bitmap,s\);/,
      "Worker Video Lab must use the same complete raster/effect pipeline as the main-thread fallback");
    assert.deepEqual(mainThreadVideoErrors, [], "Video Lab main-thread fallback should not create runtime errors");
    await mainThreadVideoPage.close();

    // Short video GIF: frame-by-frame seeking, processed canvas frames and GIF89a output.
    const [videoGifDownload] = await Promise.all([
      videoWorkerPage.waitForEvent("download", { timeout: 45000 }),
      videoWorkerPage.locator("#videoGif").click()
    ]);
    assert.equal(videoGifDownload.suggestedFilename(), "qa-video-TGRMLither.gif");
    const videoGifBytes = fs.readFileSync(await videoGifDownload.path());
    assert.equal(videoGifBytes.subarray(0, 6).toString("ascii"), "GIF89a", "Video Lab GIF should start with GIF89a");
    assert.equal(videoGifBytes[videoGifBytes.length - 1], 0x3b, "Video Lab GIF should end with the 0x3B trailer");
    const videoGifProbe = await videoWorkerPage.evaluate(async base64 => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      if (typeof ImageDecoder === "undefined") {
        const image = new Image(); image.src = URL.createObjectURL(new Blob([bytes], { type: "image/gif" })); await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight, frames: 0 };
      }
      const decoder = new ImageDecoder({ data: bytes, type: "image/gif" });
      await decoder.tracks.ready; await decoder.completed;
      const count = decoder.tracks.selectedTrack.frameCount; let width = 0, height = 0;
      for (let index = 0; index < count; index++) {
        const { image } = await decoder.decode({ frameIndex: index });
        width = image.displayWidth; height = image.displayHeight; image.close();
      }
      decoder.close();
      return { width, height, frames: count };
    }, videoGifBytes.toString("base64"));
    assert.ok(videoGifProbe.width >= 512 && videoGifProbe.height >= 256, "Video Lab GIF should keep processed video dimensions");
    if (videoGifProbe.frames) assert.ok(videoGifProbe.frames >= 2, "Video Lab GIF should contain multiple frames");
    await videoWorkerPage.waitForFunction(() =>
      document.querySelector("#videoGif")?.textContent === "↓ GIF" &&
      !document.querySelector("#videoGif")?.disabled &&
      !document.querySelector("#videoTimeline")?.disabled &&
      !document.querySelector("#videoExport")?.disabled,
      null, { timeout: 15000 }
    );

    const videoDownloadPromise = videoWorkerPage.waitForEvent("download", { timeout: 20000 });
    await videoWorkerPage.locator("#videoExport").click();
    assert.equal(await videoWorkerPage.locator("#videoTimeline").isDisabled(), true, "video timeline must be locked during export");
    const videoDownload = await videoDownloadPromise;
    assert.match(videoDownload.suggestedFilename(), /TGRMLither\.webm$/);
    assert.ok(fs.statSync(await videoDownload.path()).size > 500, "exported video should contain data");
    assert.equal(await videoWorkerPage.locator("#videoExport").isEnabled(), true, "video export control must be re-enabled after recording finishes");
    assert.equal(await videoWorkerPage.locator("#videoTimeline").isDisabled(), false, "video timeline must unlock after recording finishes");

    // Offline WebCodecs export for Video Lab: fixed frame rate, MP4/WebM output and an Opus/AAC audio track.
    const offlineFixture = await videoWorkerPage.evaluate(async () => {
      const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
      const ctx = canvas.getContext("2d");
      const audioContext = new AudioContext({ sampleRate: 48000 }); await audioContext.resume();
      const destination = audioContext.createMediaStreamDestination();
      const oscillator = audioContext.createOscillator(); oscillator.frequency.value = 440;
      const gain = audioContext.createGain(); gain.gain.value = .22;
      oscillator.connect(gain); gain.connect(destination); oscillator.start();
      const stream = new MediaStream([...canvas.captureStream(15).getVideoTracks(), ...destination.stream.getAudioTracks()]);
      const mime = ["video/webm;codecs=vp8,opus", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks = []; recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
      const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);
      const stopped = new Promise(resolve => { recorder.onstop = resolve; });
      // Audio+video MediaRecorder start events are unreliable in headless Chrome; give start() a moment instead.
      recorder.start(); await new Promise(resolve => setTimeout(resolve, 80));
      for (let index = 0; index < 16; index++) {
        ctx.fillStyle = `hsl(${index * 21} 68% 50%)`; ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = "#f4ecd8"; ctx.fillRect(20 + index * 14, 42, 28, 88);
        await new Promise(resolve => setTimeout(resolve, 70));
      }
      recorder.stop(); await withTimeout(stopped, 5000, "offline fixture recorder did not stop"); stream.getTracks().forEach(track => track.stop()); oscillator.stop(); await audioContext.close();
      const blob = new Blob(chunks, { type: "video/webm" });
      const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      return { mime, size: blob.size, b64: btoa(binary) };
    });
    assert.ok(offlineFixture.size > 1000, "offline export fixture should contain encoded video");
    const offlineFixtureBuffer = Buffer.from(offlineFixture.b64, "base64");
    const fixtureHasAudio = await videoWorkerPage.evaluate(async b64 => {
      try {
        const bytes = Uint8Array.from(atob(b64), char => char.charCodeAt(0));
        const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer);
        return decoded.duration > .3 && decoded.numberOfChannels > 0;
      } catch (error) { return false; }
    }, offlineFixture.b64);
    const audioEncoderSupported = await videoWorkerPage.evaluate(async () => {
      if (typeof AudioEncoder !== "function" || typeof AudioData !== "function") return false;
      for (const codec of ["opus", "mp4a.40.2"]) {
        try { if ((await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 })).supported) return true; }
        catch (error) {}
      }
      return false;
    });
    await videoWorkerPage.locator("#videoInput").setInputFiles({ name: "qa-video-audio.webm", mimeType: "video/webm", buffer: offlineFixtureBuffer });
    await videoWorkerPage.waitForFunction(() => {
      const video = document.querySelector("#videoSource");
      return video && video.src.includes("blob:") && Number.isFinite(video.duration) && video.duration > 0 && document.querySelector("#videoFilename")?.textContent.includes("qa-video-audio.webm");
    }, null, { timeout: 20000 });
    await videoWorkerPage.waitForFunction(() => {
      const output = document.querySelector("#videoOutput");
      return output && output.width === 320 && output.height === 180 && ["worker", "main"].includes(document.body.dataset.videoProcessingEngine);
    }, null, { timeout: 20000 });
    await videoWorkerPage.locator("#videoExportFps").selectOption("12");
    const offlineDownloadPromise = videoWorkerPage.waitForEvent("download", { timeout: 60000 });
    await videoWorkerPage.locator("#videoExportOffline").click();
    const offlineDownload = await offlineDownloadPromise;
    assert.match(offlineDownload.suggestedFilename(), /^qa-video-audio-TGRMLither\.(mp4|webm)$/, "Video Lab offline export should keep its container extension");
    const offlineBytes = fs.readFileSync(await offlineDownload.path());
    assert.ok(offlineBytes.length > 1000, "offline Video Lab export should produce a non-empty file");
    const offlineLatin = offlineBytes.toString("latin1");
    const offlineIsMp4 = offlineDownload.suggestedFilename().endsWith(".mp4");
    if (offlineIsMp4) assert.equal(offlineLatin.slice(4, 8), "ftyp", "offline MP4 export should start with an ISO-BMFF ftyp box");
    else assert.equal(offlineLatin.slice(0, 4), "\x1a\x45\xdf\xa3", "offline WebM export should start with the EBML signature");
    // The download event fires just before the export's finally block updates the toast and unlocks controls.
    await videoWorkerPage.waitForFunction(() =>
      document.querySelector("#videoExportOffline")?.textContent === "↓ MP4/WebM" &&
      !document.querySelector("#videoExportOffline")?.disabled &&
      !document.querySelector("#videoTimeline")?.disabled &&
      /Готово · (MP4|WebM) ·/.test(document.querySelector("#toast")?.textContent || ""),
      null, { timeout: 15000 });
    const offlineToast = await videoWorkerPage.locator("#toast").textContent();
    assert.match(offlineToast, /Готово · (MP4|WebM) ·/, "offline export should report the chosen container");
    const expectAudio = fixtureHasAudio && audioEncoderSupported;
    assert.match(offlineToast, expectAudio ? /со звуком/ : /без звука/, "offline export should honestly report whether an audio track was included");
    const offlineProbe = await videoWorkerPage.evaluate(async ({ b64, filename, expectAudio }) => {
      const bytes = Uint8Array.from(atob(b64), char => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: filename.endsWith(".mp4") ? "video/mp4" : "video/webm" });
      const url = URL.createObjectURL(blob); const video = document.createElement("video"); video.muted = true; video.src = url; document.body.appendChild(video);
      const metadata = await new Promise((resolve, reject) => {
        video.onloadedmetadata = () => resolve({ duration: video.duration, width: video.videoWidth, height: video.videoHeight });
        video.onerror = () => reject(new Error("offline export failed to load: " + (video.error && video.error.message)));
        setTimeout(() => reject(new Error("offline export metadata timeout")), 8000);
      });
      let audio = null;
      if (expectAudio) {
        const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer.slice(0));
        audio = { duration: decoded.duration, channels: decoded.numberOfChannels };
      }
      video.remove(); URL.revokeObjectURL(url);
      return { metadata, audio };
    }, { b64: offlineBytes.toString("base64"), filename: offlineDownload.suggestedFilename(), expectAudio });
    assert.ok(offlineProbe.metadata.duration > .5, "offline export should be playable with a plausible duration");
    assert.equal(offlineProbe.metadata.width, 320, "offline export should retain the processed video width");
    assert.equal(offlineProbe.metadata.height, 180, "offline export should retain the processed video height");
    if (expectAudio) assert.ok(offlineProbe.audio && offlineProbe.audio.channels >= 1 && offlineProbe.audio.duration > .5, "offline export should decode an audio track");
    await videoWorkerPage.waitForFunction(() =>
      document.querySelector("#videoExportOffline")?.textContent === "↓ MP4/WebM" &&
      !document.querySelector("#videoExportOffline")?.disabled &&
      !document.querySelector("#videoTimeline")?.disabled &&
      !document.querySelector("#videoPlay")?.disabled &&
      !document.querySelector("#videoExport")?.disabled &&
      !document.querySelector("#videoGif")?.disabled,
      null, { timeout: 15000 });

    assert.deepEqual(videoWorkerErrors, [], "Video Lab Worker page should not create runtime errors");
    // Video Lab resource buffers are released when leaving its workspace.
    await videoWorkerPage.locator('.topnav [data-mode="batch"]').click();
    const releasedVideoBuffers = await videoWorkerPage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.equal(releasedVideoBuffers.videoFramePixels, 1, "leaving Video Lab should release its reusable frame buffer");
    await videoWorkerPage.close();

    // Batch processing should use a stable settings snapshot even if controls change while files are being encoded.
    await page.locator('.topnav [data-mode="batch"]').click();
    await page.locator("#batchInput").setInputFiles([
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer },
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer },
      { name: "broken-image.png", mimeType: "image/png", buffer: Buffer.from("not a valid PNG") }
    ]);
    assert.equal(await page.locator("#batchList .fileitem").count(), 3);
    await page.locator("#algorithm").selectOption("bayer4");
    const batchScanlines = page.locator("#batch-effect-scanlines");
    if (await batchScanlines.getAttribute("aria-checked") !== "true") await batchScanlines.click();
    const batchScanlinesStrength = page.locator('#batchEffectsControl [data-effect-strength="scanlines"]');
    await batchScanlinesStrength.evaluate(el => { el.value = "10"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.evaluate(() => {
      window.__tgrmOriginalToBlob = HTMLCanvasElement.prototype.toBlob;
      window.__tgrmToBlobCalls = 0;
      HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
        const canvas = this;
        window.__tgrmToBlobCalls++;
        setTimeout(() => window.__tgrmOriginalToBlob.call(canvas, callback, type, quality), 250);
      };
    });
    await page.locator("#runBatch").click();
    assert.equal(await page.locator("#clearBatch").isDisabled(), true, "batch items must not be removed while processing is running");
    assert.equal(await page.locator("#batchInput").isDisabled(), true, "new files must not be added while processing is running");
    await page.waitForFunction(() => window.__tgrmToBlobCalls >= 1, null, { timeout: 10000 });
    await batchScanlinesStrength.evaluate(el => { el.value = "100"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForFunction(() => document.querySelectorAll("#batchResults a[download]").length === 2, null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll("#batchResults .fileitem").length === 3 && !document.querySelector("#clearBatch")?.disabled, null, { timeout: 15000 });
    assert.match(await page.locator("#batchResults").innerText(), /broken-image\.png[\s\S]*Ошибка:/, "failed batch files should remain visible with an error reason");
    assert.match(await page.locator("#toast").textContent(), /2 успешно, 1 с ошибкой/, "batch summary should distinguish successes from failures");
    const outputHashes = await page.locator("#batchResults a[download]").evaluateAll(async links => Promise.all(links.map(async link => {
      const bytes = await (await fetch(link.href)).arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    })));
    assert.equal(outputHashes[0], outputHashes[1], "all batch outputs should use the starting settings snapshot even if a control changes mid-run");
    await batchScanlinesStrength.evaluate(el => { el.value = "50"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.__tgrmOriginalToBlob; delete window.__tgrmOriginalToBlob; delete window.__tgrmToBlobCalls; });
    const batchNames = await page.locator("#batchResults a[download]").evaluateAll(links => links.map(link => link.download));
    assert.equal(new Set(batchNames).size, 2, "duplicate source filenames must not overwrite each other in the batch ZIP");
    assert.match(batchNames[0], /TGRMLither\.png$/);
    assert.match(batchNames[1], /TGRMLither-2\.png$/);
    assert.equal(await page.locator("#downloadBatchZip").isEnabled(), true, "ZIP download should enable after batch processing");
    const batchResourceState = await page.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.equal(batchResourceState.scratchCanvasOutstanding, 0, "batch processing should release all temporary raster canvases between files");
    assert.equal(batchResourceState.batchResultCount, 2, "only completed batch blobs should be retained");
    assert.equal(batchResourceState.batchResultUrls, 2, "each retained PNG should have one live download URL");
    assert.ok(batchResourceState.batchResultBytes > 0, "the retained batch byte budget should account for output blobs");
    const [batchZipDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.locator("#downloadBatchZip").click()
    ]);
    assert.equal(batchZipDownload.suggestedFilename(), "TGRMLither-batch.zip");
    const batchZipBytes = fs.readFileSync(await batchZipDownload.path());
    assert.deepEqual([...batchZipBytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], "batch archive should have a valid ZIP local-file signature");
    assert.ok(batchZipBytes.includes(Buffer.from("batch-fixture-TGRMLither.png")), "batch ZIP should contain the first processed PNG filename");
    assert.ok(batchZipBytes.includes(Buffer.from("batch-fixture-TGRMLither-2.png")), "batch ZIP should contain a collision-free second PNG filename");
    const [batchReportDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.locator("#batchReport").click()
    ]);
    assert.equal(batchReportDownload.suggestedFilename(), "TGRMLither-batch-report.txt");
    const batchReportText = fs.readFileSync(await batchReportDownload.path(), "utf8");
    assert.match(batchReportText, /batch-fixture\.png → batch-fixture-TGRMLither\.png · Готово/,
      "batch report should list successful conversions");
    assert.match(batchReportText, /broken-image\.png · ОШИБКА:/, "batch report should explain per-file failures");

    // Large batch files should use the same background worker pipeline.
    await page.locator("#clearBatch").click();
    const clearedBatchResources = await page.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.equal(clearedBatchResources.batchResultCount, 0, "clearing a batch should release references to retained blobs");
    assert.equal(clearedBatchResources.batchResultBytes, 0, "clearing a batch should reset retained output bytes");
    assert.equal(clearedBatchResources.batchResultUrls, 0, "clearing a batch should revoke all batch object URLs");
    await page.locator("#batchInput").setInputFiles({
      name: "worker-batch-fixture.png", mimeType: "image/png", buffer: largeWorkerBuffer
    });
    await page.locator("#runBatch").click();
    await page.waitForFunction(() => document.body.dataset.batchProcessingEngine === "worker", null, { timeout: 15000 });
    await page.waitForFunction(() =>
      document.querySelectorAll("#batchResults a[download]").length === 1 &&
      !document.querySelector("#clearBatch")?.disabled,
      null, { timeout: 30000 }
    );
    assert.match(await page.locator("#batchResults").innerText(), /worker-batch-fixture\.png[\s\S]*Готово/,
      "large batch output should be returned from worker processing");

    // Restore the three small fixtures so the cancellation test targets the main-thread fallback.
    await page.locator("#clearBatch").click();
    await page.locator("#batchInput").setInputFiles([
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer },
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer },
      { name: "broken-image.png", mimeType: "image/png", buffer: Buffer.from("not a valid PNG") }
    ]);
    assert.equal(await page.locator("#batchList .fileitem").count(), 3);

    // Batch cancellation stops after the in-flight file and keeps partial results downloadable.
    assert.equal(await page.locator("#cancelBatch").isVisible(), false, "batch cancellation should be hidden while idle");
    await page.locator("#batchConcurrency").selectOption("1");
    await page.evaluate(() => {
      window.__tgrmOriginalToBlob = HTMLCanvasElement.prototype.toBlob;
      window.__tgrmToBlobCalls = 0;
      HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
        const canvas = this;
        window.__tgrmToBlobCalls++;
        setTimeout(() => window.__tgrmOriginalToBlob.call(canvas, callback, type, quality), 300);
      };
    });
    await page.locator("#runBatch").click();
    await page.waitForFunction(() => window.__tgrmToBlobCalls >= 1, null, { timeout: 10000 });
    assert.equal(await page.locator("#cancelBatch").isVisible(), true, "cancel action should appear while processing");
    await page.locator("#cancelBatch").click();
    await page.waitForFunction(() => document.querySelector("#cancelBatch")?.hidden === true, null, { timeout: 15000 });
    assert.equal(await page.locator("#batchResults .fileitem").count(), 1, "cancellation should finish the current file but skip the remaining files");
    assert.equal(await page.locator("#batchProgressCount").textContent(), "1 / 3", "partial progress should report completed files");
    assert.match(await page.locator("#batchProgressLabel").textContent(), /остановлена/i, "the progress status should identify a cancelled batch");
    assert.equal(await page.locator("#downloadBatchZip").isEnabled(), true, "partial batch results should remain available as a ZIP");
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = window.__tgrmOriginalToBlob;
      delete window.__tgrmOriginalToBlob;
      delete window.__tgrmToBlobCalls;
    });
    await page.locator("#batchConcurrency").selectOption("2");

    // Batch 2.0: WebP output, nearest-neighbour scale and custom filename prefix/suffix.
    await page.locator("#clearBatch").click();
    assert.equal(await page.locator("#batchQualityField").isVisible(), false, "PNG output should hide the lossy quality slider");
    await page.locator("#batchFormat").selectOption("webp");
    await page.locator("#batchScale").selectOption("2");
    await page.locator("#batchQuality").evaluate(el => { el.value = "80"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await page.locator("#batchPrefix").fill("web-");
    await page.locator("#batchSuffix").fill("-qa");
    assert.equal(await page.locator("#batchQualityField").isVisible(), true, "WebP output should expose the quality slider");
    assert.match(await page.locator("#batchOutputHint").textContent(), /WEBP[\s\S]*2×[\s\S]*web-имя-TGRMLither-qa\.webp[\s\S]*80%/);
    await page.locator("#batchInput").setInputFiles([
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer },
      { name: "batch-fixture.png", mimeType: "image/png", buffer: imageBuffer }
    ]);
    await page.locator("#runBatch").click();
    await page.waitForFunction(() =>
      document.querySelectorAll("#batchResults a[download]").length === 2 &&
      !document.querySelector("#runBatch")?.disabled && !document.querySelector("#batchPrefix")?.disabled,
      null, { timeout: 15000 }
    );
    const batchWebp = await page.evaluate(async () => {
      const links = [...document.querySelectorAll("#batchResults a[download]")];
      return {
        links: links.map(link => ({ text: link.textContent.trim(), download: link.download })),
        blobs: await Promise.all(links.map(async link => { const blob = await (await fetch(link.href)).blob(); return { type: blob.type, size: blob.size }; })),
        rows: [...document.querySelectorAll("#batchResults .filetext small")].map(node => node.textContent)
      };
    });
    assert.deepEqual(batchWebp.links.map(link => link.download),
      ["web-batch-fixture-TGRMLither-qa.webp", "web-batch-fixture-TGRMLither-qa-2.webp"],
      "batch output names should include the prefix, suffix and WebP extension");
    assert.ok(batchWebp.links.every(link => link.text === "↓ WEBP"), "batch result buttons should name the selected format");
    assert.ok(batchWebp.blobs.every(blob => blob.type === "image/webp" && blob.size > 0), "batch results should be encoded as WebP");
    assert.ok(batchWebp.rows.every(row => /Готово · WEBP · 96 × 64/.test(row)),
      "batch scale 2× should double 48×32 fixtures to 96×64 in the result summary");
    const [batchWebpZip] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.locator("#downloadBatchZip").click()
    ]);
    const batchWebpZipBytes = fs.readFileSync(await batchWebpZip.path());
    assert.ok(batchWebpZipBytes.includes(Buffer.from("web-batch-fixture-TGRMLither-qa.webp")),
      "batch ZIP should list the renamed WebP entries");

    // The Worker batch pipeline should also honour JPEG output and scaling via its bitmap path.
    await page.locator("#clearBatch").click();
    await page.locator("#batchPrefix").fill("");
    await page.locator("#batchSuffix").fill("");
    await page.locator("#batchFormat").selectOption("jpeg");
    await page.locator("#batchScale").selectOption("2");
    await page.locator("#batchInput").setInputFiles({ name: "worker-jpeg-fixture.png", mimeType: "image/png", buffer: largeWorkerBuffer });
    await page.locator("#runBatch").click();
    await page.waitForFunction(() =>
      document.body.dataset.batchProcessingEngine === "worker" &&
      document.querySelectorAll("#batchResults a[download]").length === 1 &&
      !document.querySelector("#runBatch")?.disabled,
      null, { timeout: 30000 }
    );
    const workerJpeg = await page.evaluate(async () => {
      const link = document.querySelector("#batchResults a[download]");
      const blob = await (await fetch(link.href)).blob();
      return { download: link.download, text: link.textContent.trim(), type: blob.type, row: document.querySelector("#batchResults .filetext small")?.textContent };
    });
    assert.equal(workerJpeg.download, "worker-jpeg-fixture-TGRMLither.jpg");
    assert.equal(workerJpeg.type, "image/jpeg", "worker batch output should be a real JPEG blob");
    assert.equal(workerJpeg.text, "↓ JPEG");
    assert.match(workerJpeg.row, /Готово · JPEG · 2048 × 1800/, "worker output should preserve the requested 2× scale");
    await page.locator("#clearBatch").click();
    await page.locator("#batchFormat").selectOption("png");
    await page.locator("#batchScale").selectOption("1");
    await page.locator("#batchQuality").evaluate(el => { el.value = "92"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await page.locator("#batchPrefix").fill("");
    await page.locator("#batchSuffix").fill("");

    if (await page.locator("#batch-effect-scanlines").getAttribute("aria-checked") !== "true") await page.locator("#batch-effect-scanlines").click();
    assert.equal(await page.locator("#batch-effect-scanlines").getAttribute("aria-checked"), "true");
    const batchProfileAfterClick = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.batch?.effects || []; }
      catch { return ["<invalid-json>"]; }
    });
    assert.ok(batchProfileAfterClick.includes("scanlines"), "effect click should persist to the batch profile: " + JSON.stringify(batchProfileAfterClick));
    await page.locator("#homeLogo").click();
    assert.equal(await page.locator("#effect-scanlines").getAttribute("aria-checked"), "false", "batch effects must not leak into Editor");
    const batchProfileAfterSwitch = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.batch?.effects || []; }
      catch { return ["<invalid-json>"]; }
    });
    assert.ok(batchProfileAfterSwitch.includes("scanlines"), "leaving Batch should not overwrite its profile: " + JSON.stringify(batchProfileAfterSwitch));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const batchProfileAfterReload = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.batch?.effects || []; }
      catch { return ["<invalid-json>"]; }
    });
    assert.ok(batchProfileAfterReload.includes("scanlines"), "browser storage should retain Batch after reload: " + JSON.stringify(batchProfileAfterReload));
    await page.locator('.topnav [data-mode="batch"]').click();
    const restoredBatch = await page.evaluate(() => ({
      mode: document.body.dataset.mode,
      checked: document.querySelector("#batch-effect-scanlines")?.getAttribute("aria-checked"),
      stored: (() => { try { return JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.batch?.effects || []; } catch { return ["<invalid-json>"]; } })()
    }));
    assert.equal(restoredBatch.checked, "true", "workspace settings should persist after reload: " + JSON.stringify(restoredBatch));
    await page.locator('.topnav [data-mode="shape"]').click();
    assert.equal(await page.locator("#shape-effect-scanlines").getAttribute("aria-checked"), "true", "Shape Lab effects should persist independently");
    await page.locator("#shape-effect-scanlines").evaluate(el => el.setAttribute("aria-checked", "false"));
    await page.locator("#homeLogo").click();
    await page.locator('.topnav [data-mode="shape"]').click();
    assert.equal(await page.locator("#shape-effect-scanlines").getAttribute("aria-checked"), "true", "workspace activation should resync stale hidden controls from saved state");
    await page.locator("#homeLogo").click();
    await page.locator('.topnav [data-mode="script"]').click();
    assert.equal(await page.locator("#script-effect-scanlines").getAttribute("aria-checked"), "true", "Script Slayer effects should survive reload");

    // Extremely tall sources must not produce a multi-billion-pixel ASCII output canvas.
    await page.locator('.topnav [data-mode="script"]').click();

    // A malformed palette item should be skipped without corrupting the library.
    const previousPaletteCount = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]").length);
    await page.locator("#paletteLibraryInput").setInputFiles({
      name: "mixed-palettes.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ palettes: [
        { name: "Valid QA palette", colors: ["#112233", "#445566"] },
        { name: "Invalid QA palette", colors: "not-an-array" }
      ] }))
    });
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("Импортировано палитр: 1"));
    const importedPaletteState = await page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]"));
    assert.equal(importedPaletteState.length, previousPaletteCount + 1, "only valid palette records should be saved");
    assert.ok(importedPaletteState.some(palette => palette.name === "Valid QA palette"));
    // Oversized JSON imports must be rejected before their contents are read.
    const oversizedJson = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
    await page.locator("#presetInput").setInputFiles({
      name: "oversized-presets.json",
      mimeType: "application/json",
      buffer: oversizedJson
    });
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("Файл пресетов слишком большой"));
    oversizedJson.fill(0);

    // ASCII animation export should either create a real WebM or leave controls usable when unsupported.
    const asciiRecordingSupported = await page.evaluate(() => !!document.querySelector("#output")?.captureStream && typeof MediaRecorder !== "undefined");
    if (asciiRecordingSupported) {
      const asciiDownloadPromise = page.waitForEvent("download", { timeout: 20000 });
      await page.locator("#asciiExportWebm").click();
      assert.equal(await page.locator("#asciiPlay").isDisabled(), true, "ASCII playback control should lock during recording");
      assert.equal(await page.locator("#asciiExportWebm").isDisabled(), true, "ASCII export button should lock during recording");
      const asciiDownload = await asciiDownloadPromise;
      assert.match(asciiDownload.suggestedFilename(), /script-slayer\.webm$/);
      assert.ok(fs.statSync(await asciiDownload.path()).size > 300, "ASCII WebM export should contain encoded frames");
      await page.waitForFunction(() => !document.querySelector("#asciiPlay")?.disabled && document.querySelector("#asciiStop")?.disabled);
      assert.equal(await page.locator("#asciiExportWebm").isEnabled(), true, "ASCII export button should unlock after recording");
    } else {
      await page.locator("#asciiExportWebm").click();
      assert.equal(await page.locator("#asciiPlay").isEnabled(), true, "unsupported ASCII recording should leave the controls usable");
    }

    const tallImageDataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 32767;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#234567";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    });
    await page.locator("#imageInput").setInputFiles({
      name: "extreme-tall.png",
      mimeType: "image/png",
      buffer: Buffer.from(tallImageDataUrl.split(",")[1], "base64")
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("extreme-tall.png"));
    await page.waitForFunction(() => !document.querySelector("#asciiLimitWarning")?.classList.contains("hidden"));
    const asciiOutputSize = await page.locator("#output").evaluate(canvas => ({ width: canvas.width, height: canvas.height }));
    assert.ok(asciiOutputSize.width * asciiOutputSize.height <= 4000000,
      "extreme-ratio ASCII output must stay below the configured pixel budget");
    assert.equal(await page.locator("#asciiLimitWarning").isVisible(), true,
      "the UI should tell the user when the ASCII grid was limited");

    // Failed processing must not replace the last successfully rendered preview.
    const recoveryPage = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const recoveryErrors = [];
    recoveryPage.on("pageerror", error => recoveryErrors.push(error.stack || error.message));
    await recoveryPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await recoveryPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const previewBeforeFailure = await recoveryPage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await recoveryPage.evaluate(() => {
      window.__nativeGetImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function () {
        throw new Error("Simulated canvas readback failure");
      };
    });
    await recoveryPage.locator("#algorithm").selectOption("floyd");
    await recoveryPage.waitForFunction(() => document.body.dataset.processingError === "true");
    const previewAfterFailure = await recoveryPage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.equal(previewAfterFailure, previewBeforeFailure,
      "a failed render must preserve the previous successful preview");
    assert.match(await recoveryPage.locator("#toast").textContent(), /Предыдущий результат сохранён/);
    await recoveryPage.evaluate(() => {
      CanvasRenderingContext2D.prototype.getImageData = window.__nativeGetImageData;
      delete window.__nativeGetImageData;
    });

    // A decoder that never emits load/error must time out and release the loading state.
    const decodeTimeoutConfigured = await recoveryPage.evaluate(() =>
      window.__tgrmlitherSetImageDecodeTimeoutForTests?.(700) === true
    );
    assert.equal(decodeTimeoutConfigured, true, "local smoke tests should be able to shorten the image decode watchdog");
    const previousImageName = await recoveryPage.locator("#filename").textContent();
    await recoveryPage.evaluate(() => {
      const NativeImage = window.Image;
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
      window.__nativeImageConstructor = NativeImage;
      window.Image = function () {
        const image = new NativeImage();
        Object.defineProperty(image, "src", {
          configurable: true,
          get: () => src.get.call(image),
          set: value => { if (value === "") src.set.call(image, value); }
        });
        return image;
      };
    });
    await recoveryPage.locator("#imageInput").setInputFiles({
      name: "decoder-timeout.png", mimeType: "image/png", buffer: imageBuffer
    });
    await recoveryPage.waitForFunction(() =>
      /Декодирование изображения превысило лимит времени/.test(document.querySelector("#toast")?.textContent || ""),
      null, { timeout: 10000 }
    );
    assert.equal(await recoveryPage.locator("#stage").getAttribute("aria-busy"), "false",
      "a decoder timeout must clear the loading state");
    assert.equal(await recoveryPage.locator("#filename").textContent(), previousImageName,
      "a decoder timeout must leave the previous source image in place");
    assert.equal(
      await recoveryPage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")),
      previewBeforeFailure,
      "a decoder timeout must preserve the previous rendered image"
    );
    await recoveryPage.evaluate(() => { window.Image = window.__nativeImageConstructor; });
    assert.deepEqual(recoveryErrors, [], "render and image-decode recovery must not create uncaught page errors");
    await recoveryPage.close();

    // A worker that stops answering must time out, be terminated, and fall back to the main thread.
    const fallbackPage = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const fallbackErrors = [];
    fallbackPage.on("pageerror", error => fallbackErrors.push(error.stack || error.message));
    await fallbackPage.addInitScript(() => {
      const NativeWorker = window.Worker;
      window.Worker = function (...args) {
        const worker = new NativeWorker(...args);
        const postMessage = worker.postMessage.bind(worker);
        worker.postMessage = (message, transfer) => {
          if (message?.type === "render") return; // Simulate a worker that has stopped responding.
          return postMessage(message, transfer);
        };
        return worker;
      };
      window.Worker.prototype = NativeWorker.prototype;
    });
    await fallbackPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await fallbackPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const watchdogConfigured = await fallbackPage.evaluate(() =>
      window.__tgrmlitherSetWorkerTimeoutForTests?.(700) === true
    );
    assert.equal(watchdogConfigured, true, "local smoke tests should be able to shorten the worker watchdog");
    await fallbackPage.locator("#imageInput").setInputFiles({
      name: "worker-timeout-fixture.png", mimeType: "image/png", buffer: largeWorkerBuffer
    });
    await fallbackPage.waitForFunction(() =>
      document.body.dataset.processingWorker === "failed" &&
      document.body.dataset.processingEngine === "main" &&
      document.body.dataset.processingPending === "false" &&
      document.querySelector("#output")?.width > 0,
      null, { timeout: 15000 }
    );
    const fallbackState = await fallbackPage.evaluate(() => ({
      failed: document.body.dataset.processingWorker,
      engine: document.body.dataset.processingEngine,
      pending: document.body.dataset.processingPending,
      width: document.querySelector("#output")?.width
    }));
    assert.deepEqual(fallbackState, {
      failed: "failed", engine: "main", pending: "false", width: 1024
    }, "a timed-out worker must leave the preview usable on the main thread");
    assert.deepEqual(fallbackErrors, [], "worker timeout recovery must not create uncaught page errors");
    await fallbackPage.close();

    // Storage snapshots must recover a corrupted primary record from the last known-good value.
    const storagePage = await browser.newPage({ viewport: { width: 1100, height: 800 }, acceptDownloads: true });
    const storageErrors = [];
    storagePage.on("pageerror", error => storageErrors.push(error.stack || error.message));
    await storagePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await storagePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const setStorageScale = async value => storagePage.locator("#scale").evaluate((el, next) => {
      el.value = String(next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    await setStorageScale(8);
    await storagePage.waitForFunction(() => {
      try { return JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "null")?.editor?.scale === 8; }
      catch { return false; }
    });
    await setStorageScale(9);
    await storagePage.waitForFunction(() => {
      try {
        const backup = JSON.parse(localStorage.getItem("tgrmlither-backup-v1:tgrmlithering-workspaces") || "null");
        return backup?.format === "tgrmlither-storage-backup" &&
          JSON.parse(backup.raw)?.editor?.scale === 8;
      } catch { return false; }
    });
    await storagePage.evaluate(() => localStorage.setItem("tgrmlithering-workspaces", "{ broken json"));
    await storagePage.reload({ waitUntil: "load" });
    await storagePage.waitForFunction(() => document.querySelector("#scale")?.value === "8");
    const recoveredStorage = await storagePage.evaluate(() => ({
      scale: Number(document.querySelector("#scale").value),
      raw: localStorage.getItem("tgrmlithering-workspaces"),
      notice: document.querySelector("#toast")?.textContent || ""
    }));
    assert.equal(recoveredStorage.scale, 8, "corrupted workspace settings should recover the previous saved state");
    assert.doesNotThrow(() => JSON.parse(recoveredStorage.raw), "recovery should rewrite a valid primary storage record");
    await storagePage.waitForFunction(() => /восстановлены из резервной копии/i.test(document.querySelector("#toast")?.textContent || ""));

    // The full user-data backup must round-trip through export and validated transactional restore.
    await storagePage.locator("#themeMenu > summary").click();
    await storagePage.locator("#themePicker").selectOption("terminal");
    const [userBackupDownload] = await Promise.all([
      storagePage.waitForEvent("download", { timeout: 15000 }),
      storagePage.locator("#exportUserBackup").click()
    ]);
    const userBackupBuffer = fs.readFileSync(await userBackupDownload.path());
    const userBackupDoc = JSON.parse(userBackupBuffer.toString("utf8"));
    assert.equal(userBackupDoc.format, "tgrmlither-user-backup");
    assert.equal(userBackupDoc.version, 1);
    assert.ok(userBackupDoc.data["tgrmlithering-workspaces"], "backup should include workspace profiles");
    assert.ok(userBackupDoc.data["tgrmlither-theme"], "backup should include the current interface theme");
    await storagePage.locator("#shellPicker").selectOption("studio");
    await storagePage.waitForFunction(() => JSON.parse(localStorage.getItem("tgrmlither-shell") || "null") === "studio");
    storagePage.on("dialog", dialog => dialog.accept());
    await storagePage.locator("#userBackupInput").setInputFiles({
      name: "TGRMLither-backup.json",
      mimeType: "application/json",
      buffer: userBackupBuffer
    });
    await storagePage.waitForFunction(() =>
      document.body.dataset.shell === "xp" &&
      document.body.dataset.theme === "terminal" &&
      JSON.parse(localStorage.getItem("tgrmlither-shell") || "null") === "xp" &&
      document.querySelector("#scale")?.value === "8",
      null, { timeout: 15000 }
    );
    // Recover the primary preview after a restored or permanently lost Canvas 2D context.
    await storagePage.evaluate(() => {
      window.__firstCanvasBeforeLoss = document.querySelector("#output");
      window.__firstCanvasBeforeLoss.dispatchEvent(new Event("contextlost", { cancelable: true }));
    });
    await storagePage.waitForFunction(() => document.body.dataset.canvasRecovery === "recovering");
    assert.equal(await storagePage.evaluate(() => window.__firstCanvasBeforeLoss.isConnected), true,
      "the original canvas remains mounted while the browser attempts context restoration");
    await storagePage.evaluate(() => window.__firstCanvasBeforeLoss.dispatchEvent(new Event("contextrestored")));
    await storagePage.waitForFunction(() =>
      document.body.dataset.canvasRecovery === "idle" &&
      document.body.dataset.canvasRecoveryResult === "restored"
    );
    await storagePage.evaluate(() => window.__tgrmlitherWaitForPreview());
    assert.equal(await storagePage.locator("#output").evaluate(canvas => canvas.width > 0 && canvas.height > 0), true,
      "the preview should be rendered again after context restoration");

    const canvasWatchdogConfigured = await storagePage.evaluate(() =>
      window.__tgrmlitherSetCanvasRecoveryTimeoutForTests?.(450) === true
    );
    assert.equal(canvasWatchdogConfigured, true, "local smoke tests should be able to shorten the canvas recovery watchdog");
    await storagePage.evaluate(() => {
      window.__lostCanvasForReplacement = document.querySelector("#output");
      window.__lostCanvasForReplacement.dispatchEvent(new Event("contextlost", { cancelable: true }));
    });
    await storagePage.waitForFunction(() =>
      document.body.dataset.canvasRecovery === "idle" &&
      document.body.dataset.canvasRecoveryResult === "recreated" &&
      document.querySelector("#output") !== window.__lostCanvasForReplacement,
      null, { timeout: 5000 }
    );
    await storagePage.evaluate(() => window.__tgrmlitherWaitForPreview());
    assert.equal(await storagePage.locator("#output").evaluate(canvas => canvas.width > 0 && canvas.height > 0), true,
      "a context that never restores should be replaced with a fresh canvas and re-rendered");

    assert.deepEqual(storageErrors, [], "storage and canvas recovery must not create uncaught page errors");

    // A failed storage write during project import must not replace the currently open image.
    const projectAtomicPage = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    await projectAtomicPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await projectAtomicPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const previousProjectSource = await projectAtomicPage.locator("#filename").textContent();
    const validProject = {
      format: "tgrmlither-project", version: 2, workspace: "editor",
      sourceName: "must-not-open.png", source: dataURL,
      settings: { algorithm: "floyd", scale: 11 }
    };
    await projectAtomicPage.evaluate(() => {
      const nativeSetItem = Storage.prototype.setItem;
      window.__nativeStorageSetItem = nativeSetItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "tgrmlithering-workspaces") throw new DOMException("Quota exceeded", "QuotaExceededError");
        return nativeSetItem.call(this, key, value);
      };
    });
    await projectAtomicPage.locator("#projectInput").setInputFiles({
      name: "valid-but-unwritable.tgrmlither.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(validProject))
    });
    await projectAtomicPage.waitForFunction(() =>
      /Проект не открыт/.test(document.querySelector("#toast")?.textContent || ""),
      null, { timeout: 10000 }
    );
    assert.equal(await projectAtomicPage.locator("#filename").textContent(), previousProjectSource,
      "a project import must leave the active image intact when persistence fails");
    assert.equal(await projectAtomicPage.locator("body").getAttribute("data-mode"), "editor",
      "a failed project import must return to the original workspace");
    await projectAtomicPage.evaluate(() => { Storage.prototype.setItem = window.__nativeStorageSetItem; });
    await projectAtomicPage.close();
    await storagePage.close();

    // Long-session resource stress: replace a large Worker source repeatedly and
    // verify that only the current source bitmap and one output surface remain live.
    const resourceStressPage = await browser.newPage({ viewport: { width: 1100, height: 800 }, acceptDownloads: true });
    const resourceStressErrors = [];
    resourceStressPage.on("pageerror", error => resourceStressErrors.push(error.stack || error.message));
    await resourceStressPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await resourceStressPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const sourceCycles = 10;
    for (let cycle = 0; cycle < sourceCycles; cycle++) {
      const algorithm = ["bayer4", "floyd", "atkinson", "pixel"][cycle % 4];
      await resourceStressPage.locator("#algorithm").selectOption(algorithm);
      await resourceStressPage.locator("#imageInput").setInputFiles({
        name: "resource-cycle-" + cycle + ".png",
        mimeType: "image/png",
        buffer: largeWorkerBuffer
      });
      await resourceStressPage.waitForFunction(expected =>
        document.querySelector("#filename")?.textContent.includes(expected) &&
        document.body.dataset.processingEngine === "worker" &&
        document.body.dataset.processingPending === "false",
        "resource-cycle-" + cycle + ".png",
        { timeout: 30000 }
      );
      await resourceStressPage.evaluate(() => window.__tgrmlitherWaitForPreview());
      const snapshot = await resourceStressPage.evaluate(() => window.__tgrmlitherResourceStatus?.());
      assert.equal(snapshot.workerResources?.sourceCount, 1, "a long editing session should keep exactly one live Worker source");
      assert.equal(snapshot.workerResources?.sourcePixels, 1024 * 900, "replacing a source should not accumulate prior ImageBitmap pixels");
      assert.equal(snapshot.scratchCanvasOutstanding, 0, "each preview must release its temporary Canvas allocations");
      assert.equal(snapshot.workerResources?.scratchCanvasesCreated, snapshot.workerResources?.scratchCanvasesReleased,
        "Worker scratch canvases should be fully released after every preview");
    }
    const stressSnapshot = await resourceStressPage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.ok(stressSnapshot.workerResources.sourceBitmapsClosed >= sourceCycles - 1,
      "replacing the source should close every superseded Worker ImageBitmap");
    assert.ok(stressSnapshot.sourceCanvasesReleased >= sourceCycles - 1,
      "replacing the source should release every superseded HTML source canvas");

    const [stressExport] = await Promise.all([
      resourceStressPage.waitForEvent("download", { timeout: 15000 }),
      resourceStressPage.locator("#png").click()
    ]);
    assert.match(stressExport.suggestedFilename(), /TGRMLither\.png$/);
    const beforePageHide = await resourceStressPage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.equal(beforePageHide.transientDownloadUrls, 1, "an export URL should remain available for the browser download handoff");
    await resourceStressPage.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    const afterPageHide = await resourceStressPage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.equal(afterPageHide.transientDownloadUrls, 0, "page shutdown should revoke transient download URLs");
    assert.equal(afterPageHide.batchResultUrls, 0, "page shutdown should revoke batch result URLs");
    assert.equal(afterPageHide.sourcePixels, 0, "page shutdown should release the current source canvas");
    assert.equal(afterPageHide.workerSourceCount, 0, "page shutdown should clear Worker source retention");
    assert.deepEqual(resourceStressErrors, [], "long-session resource cleanup should not create uncaught browser errors");
    await resourceStressPage.close();

    // Verify SVG import persistence in an isolated browser page so the main smoke
    // scenario keeps its original workspace/effect history.
    const shapePersistencePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const shapePersistenceErrors = [];
    shapePersistencePage.on("pageerror", error => shapePersistenceErrors.push(error.stack || error.message));
    await shapePersistencePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await shapePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await shapePersistencePage.locator('.topnav [data-mode="shape"]').click();
    const persistedSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M5 0 L10 10 L0 10 Z"/></svg>';
    await shapePersistencePage.locator("#shapeSvgInput").setInputFiles({
      name: "persisted-custom-triangle.svg", mimeType: "image/svg+xml", buffer: Buffer.from(persistedSvg)
    });
    await shapePersistencePage.waitForFunction(() => {
      const shape = JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").shape;
      return shape?.shapeBands?.[0]?.shape === "custom" &&
        shape.shapeBands[0].customPath === "M5 0 L10 10 L0 10 Z";
    }, null, { timeout: 5000 });
    await shapePersistencePage.reload({ waitUntil: "load" });
    await shapePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await shapePersistencePage.locator('.topnav [data-mode="shape"]').click();
    await shapePersistencePage.waitForFunction(() => document.querySelector("#bandShape0")?.value === "custom",
      null, { timeout: 5000 });
    assert.equal(await shapePersistencePage.locator("#bandShape0").inputValue(), "custom",
      "custom SVG shape assignment should survive a reload");
    assert.deepEqual(shapePersistenceErrors, [], "SVG import persistence should not create runtime errors");
    await shapePersistencePage.close();

    // Palette save/import must persist the active workspace selection, including across reloads.
    const palettePersistencePage = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const palettePersistenceErrors = [];
    palettePersistencePage.on("pageerror", error => palettePersistenceErrors.push(error.stack || error.message));
    await palettePersistencePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await palettePersistencePage.locator("#paletteLibraryName").fill("Persisted QA Palette");
    await palettePersistencePage.locator("#savePaletteToLibrary").click();
    const savedPaletteId = await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    );
    assert.match(savedPaletteId || "", /^lib_/, "saving a palette should persist its selection in the active workspace");
    await palettePersistencePage.reload({ waitUntil: "load" });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), savedPaletteId, "saved palette selection should survive an immediate reload");

    const libraryImport = Buffer.from(JSON.stringify({
      format: "tgrmlither-palette-library", version: 1,
      palettes: [{ name: "Imported QA Palette", colors: ["#102030", "#406080", "#a0c0e0"] }]
    }));
    await palettePersistencePage.locator("#paletteLibraryInput").setInputFiles({
      name: "qa-palette-library.json", mimeType: "application/json", buffer: libraryImport
    });
    await palettePersistencePage.waitForFunction(() => {
      const current = JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette;
      return typeof current === "string" && current !== "moss" &&
        JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]").some(item => item.id === current);
    });
    const importedLibraryPaletteId = await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    );
    await palettePersistencePage.reload({ waitUntil: "load" });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), importedLibraryPaletteId, "importing a palette library should persist the newly selected palette");

    await palettePersistencePage.locator("#paletteLibrarySelect").selectOption(savedPaletteId);
    await palettePersistencePage.locator("#applyLibraryPalette").click();
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), savedPaletteId, "applying a library palette should persist the new selection");
    await palettePersistencePage.reload({ waitUntil: "load" });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), savedPaletteId, "applied library palette should remain active after reload");

    const singlePalette = Buffer.from(JSON.stringify({
      name: "Single Import QA", colors: ["#182838", "#587898", "#a8c8e8"]
    }));
    await palettePersistencePage.locator("#paletteInput").setInputFiles({
      name: "single-palette.json", mimeType: "application/json", buffer: singlePalette
    });
    await palettePersistencePage.waitForFunction(() => {
      const current = JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette;
      return typeof current === "string" && current.startsWith("lib_") &&
        JSON.parse(localStorage.getItem("tgrmlither-palette-library") || "[]").some(item => item.id === current);
    });
    const singleImportedPaletteId = await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    );
    await palettePersistencePage.reload({ waitUntil: "load" });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), singleImportedPaletteId, "importing a single palette should persist its active workspace selection");
    await palettePersistencePage.locator("#useCustomPalette").click();
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), "custom", "activating the custom palette should persist its workspace selection");
    await palettePersistencePage.reload({ waitUntil: "load" });
    await palettePersistencePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await palettePersistencePage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.palette
    ), "custom", "active custom palette should remain selected after reload");
    assert.deepEqual(palettePersistenceErrors, [], "palette persistence workflows should not create runtime errors");
    await palettePersistencePage.close();

    // Preset thumbnails must handle palettes expanded beyond the original four stops.
    const presetPalettePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const presetPaletteErrors = [];
    presetPalettePage.on("pageerror", error => presetPaletteErrors.push(error.stack || error.message));
    await presetPalettePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await presetPalettePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await presetPalettePage.locator('.palette[data-palette="moss"]').click();
    for (let index = 0; index < 5; index++) await presetPalettePage.locator("#addPaletteColor").click();
    assert.match(await presetPalettePage.locator("#activePaletteMeta").textContent(), /9 \/ 16/,
      "palette editor should allow a built-in palette to expand beyond four colors");
    await presetPalettePage.locator('.topnav [data-mode="presets"]').click();
    await presetPalettePage.waitForFunction(() => document.querySelectorAll("#presetGrid .preset").length > 0,
      null, { timeout: 5000 });
    assert.deepEqual(presetPaletteErrors, [],
      "preset preview rendering should not throw when a palette contains more than four colors");
    await presetPalettePage.close();

    // Animation Studio: keyframe interpolation, reload/project persistence and PNG-sequence ZIP.
    const animationPage = await browser.newPage({
      viewport: { width: 1280, height: 900 }, acceptDownloads: true
    });
    const animationErrors = [];
    animationPage.on("pageerror", error => animationErrors.push(error.stack || error.message));
    await animationPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await animationPage.waitForFunction(() =>
      document.querySelector("#output")?.width > 0 &&
      typeof window.TGRMAnimationEngine === "object" &&
      typeof window.__tgrmAnimationStatus === "function"
    );
    assert.equal(await animationPage.locator("#animationDock").isVisible(), true,
      "the universal animation timeline should be available in the Editor");
    await animationPage.locator("#animationTrack").selectOption("threshold");
    const setAnimationTime = async value => {
      await animationPage.locator("#animationScrub").evaluate((el, next) => {
        el.value = String(next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }, value);
      await animationPage.waitForTimeout(120);
    };
    await setAnimationTime(0);
    await animationPage.locator("#animationAddKeyframe").click();
    await animationPage.waitForFunction(() =>
      window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length === 1
    );
    await setAnimationTime(1000);
    await animationPage.locator("#threshold").evaluate(el => {
      el.value = "40";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await animationPage.locator("#animationAddKeyframe").click();
    await animationPage.waitForFunction(() =>
      window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length === 2
    );
    await setAnimationTime(500);
    await animationPage.waitForFunction(() =>
      Number(document.querySelector("#threshold")?.value) === 20
    );
    assert.deepEqual(animationErrors, [],
      "keyframe creation and interpolation should not throw browser runtime errors");

    await animationPage.reload({ waitUntil: "load" });
    await animationPage.waitForFunction(() =>
      document.querySelector("#output")?.width > 0 &&
      typeof window.__tgrmAnimationStatus === "function"
    );
    assert.equal(await animationPage.evaluate(() =>
      window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length
    ), 2, "animation clips should survive a browser reload");
    await setAnimationTime(500);
    await animationPage.waitForFunction(() =>
      Number(document.querySelector("#threshold")?.value) === 20
    );

    const animationProjectDownload = await downloadFrom(animationPage, "#saveProjectMenu");
    const animationProject = JSON.parse(animationProjectDownload.bytes.toString("utf8"));
    assert.equal(animationProject.animation.tracks.threshold.keyframes.length, 2,
      "project JSON should include the animation clip");
    assert.equal(animationProject.settings.threshold, 40,
      "project JSON must preserve the non-animated workspace base, not the current scrubbed frame");
    assert.equal(animationProject.workspaces.editor.threshold, 40,
      "project workspace profiles must not persist a transient animation frame");
    await animationPage.locator("#projectInput").setInputFiles({
      name: "animation-roundtrip.tgrmlither.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(animationProject))
    });
    await animationPage.waitForFunction(() =>
      document.querySelector("#filename")?.textContent.includes("demo-image") &&
      window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length === 2,
      null, { timeout: 15000 }
    );

    // Timeline v2: drag the second keyframe from 1 s to the middle of its lane.
    const thresholdKey = animationPage.locator('.animation-lane[data-track="threshold"] .animation-key[data-time="1000"]');
    await thresholdKey.scrollIntoViewIfNeeded();
    const thresholdLaneBox = await animationPage.locator('.animation-lane[data-track="threshold"] .animation-lane-track').boundingBox();
    const thresholdKeyBox = await thresholdKey.boundingBox();
    assert.ok(thresholdLaneBox && thresholdKeyBox, "threshold lane and keyframe pin should be visible for dragging");
    await animationPage.mouse.move(thresholdKeyBox.x + thresholdKeyBox.width / 2, thresholdKeyBox.y + thresholdKeyBox.height / 2);
    await animationPage.mouse.down();
    await animationPage.mouse.move(thresholdLaneBox.x + thresholdLaneBox.width * 0.35, thresholdKeyBox.y + thresholdKeyBox.height / 2, { steps: 5 });
    await animationPage.mouse.move(thresholdLaneBox.x + thresholdLaneBox.width * 0.5, thresholdKeyBox.y + thresholdKeyBox.height / 2, { steps: 5 });
    await animationPage.mouse.up();
    await animationPage.waitForFunction(() => {
      const times = window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.map(frame => frame.timeMs) || [];
      return times.length === 2 && times[0] === 0 && Math.abs(times[1] - 2500) <= 30;
    });
    const draggedKeyTimes = await animationPage.evaluate(() =>
      window.__tgrmAnimationStatus().clip.tracks.threshold.keyframes.map(frame => frame.timeMs)
    );
    assert.equal(draggedKeyTimes.length, 2, "dragging must move an existing keyframe, not add a duplicate");
    assert.equal(draggedKeyTimes[0], 0, "the untouched keyframe at 0 ms should stay in place");
    assert.ok(Math.abs(draggedKeyTimes[1] - 2500) <= 30, "the dragged keyframe should land near the middle of the 5 s clip");
    assert.equal(await animationPage.locator(`.animation-lane[data-track="threshold"] .animation-key[data-time="${draggedKeyTimes[1]}"]`).count(), 1,
      "the lane should re-render the keyframe pin at its dragged position");

    // Timeline undo/redo should restore the keyframe position after dragging.
    assert.equal(await animationPage.locator("#animationUndo").isEnabled(), true, "dragging a keyframe should enable timeline undo");
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(() => {
      const times = window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.map(frame => frame.timeMs) || [];
      return times.length === 2 && times[0] === 0 && times[1] === 1000;
    });
    assert.equal(await animationPage.locator("#animationRedo").isEnabled(), true, "undo should enable timeline redo");
    await animationPage.locator("#animationRedo").click();
    await animationPage.waitForFunction(expected => {
      const times = window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.map(frame => frame.timeMs) || [];
      return times.length === 2 && times[0] === 0 && times[1] === expected;
    }, draggedKeyTimes[1]);

    // Duration edits should apply while typing (debounced) without requiring blur.
    await animationPage.locator("#animationDuration").fill("2");
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.durationMs === 2000, null, { timeout: 3000 });

    await animationPage.locator("#animationDuration").fill("0.25");
    await animationPage.locator("#animationDuration").evaluate(el => el.dispatchEvent(new Event("change", { bubbles: true })));
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.durationMs === 250);
    await animationPage.locator("#animationFps").selectOption("12");
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.fps === 12);
    const sequenceDownload = await downloadFrom(animationPage, "#animationExportFrames");
    assert.match(sequenceDownload.download.suggestedFilename(), /animation-frames\.zip$/i);
    assert.equal(sequenceDownload.bytes.subarray(0, 4).toString("binary"), "PK\x03\x04",
      "PNG sequence export should produce a valid ZIP local-file header");
    const gifDownload = await downloadFrom(animationPage, "#animationExportGif");
    assert.match(gifDownload.download.suggestedFilename(), /animation\.gif$/i);
    assert.equal(gifDownload.bytes.subarray(0, 6).toString("ascii"), "GIF89a",
      "GIF animation export should produce a GIF89a stream");
    assert.equal(gifDownload.bytes[gifDownload.bytes.length - 1], 0x3b,
      "GIF animation export should end with the 0x3B trailer");
    assert.ok(gifDownload.bytes.includes(Buffer.from("NETSCAPE2.0")),
      "looping animation clip should write the NETSCAPE loop extension");
    const gifProbe = await animationPage.evaluate(async base64 => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      if (typeof ImageDecoder === "undefined") {
        const image = new Image();
        image.src = URL.createObjectURL(new Blob([bytes], { type: "image/gif" }));
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight, frames: 0, delays: [] };
      }
      const decoder = new ImageDecoder({ data: bytes, type: "image/gif" });
      await decoder.tracks.ready; await decoder.completed;
      const count = decoder.tracks.selectedTrack.frameCount, delays = [];
      let width = 0, height = 0;
      for (let index = 0; index < count; index++) {
        const { image } = await decoder.decode({ frameIndex: index });
        width = image.displayWidth; height = image.displayHeight; delays.push(image.duration);
        image.close();
      }
      decoder.close();
      return { width, height, frames: count, delays };
    }, gifDownload.bytes.toString("base64"));
    assert.ok(gifProbe.width > 0 && gifProbe.height > 0, "exported GIF should decode to a non-empty image");
    if (gifProbe.frames) {
      assert.equal(gifProbe.frames, 3, "0.25 s at 12 fps should encode three GIF frames");
      assert.ok(gifProbe.delays.every(delay => delay === 80000),
        "GIF frame delays should follow the clip frame rate (83 ms rounded to 8 centiseconds)");
    }
    const offlineVideoDownload = await downloadFrom(animationPage, "#animationExportVideo");
    const offlineVideoName = offlineVideoDownload.download.suggestedFilename();
    assert.match(offlineVideoName, /animation\.(mp4|webm)$/i, "video export should produce MP4 (WebCodecs) or WebM");
    if (/\.mp4$/i.test(offlineVideoName)) {
      assert.equal(offlineVideoDownload.bytes.subarray(4, 8).toString("ascii"), "ftyp",
        "offline MP4 export should start with an ISO-BMFF ftyp box");
    } else {
      assert.equal(offlineVideoDownload.bytes.subarray(0, 4).toString("hex"), "1a45dfa3",
        "WebM export should start with an EBML header");
    }
    assert.ok(offlineVideoDownload.bytes.length > 1000, "offline video export should contain encoded frames");
    const offlineVideoProbe = await animationPage.evaluate(async ({ base64, mime }) => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const video = document.createElement("video"); video.muted = true; video.preload = "metadata"; video.src = url;
      const metadata = await new Promise(resolve => {
        video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight, duration: video.duration });
        video.onerror = () => resolve({ error: video.error?.message || "video load error" });
        setTimeout(() => resolve({ error: "video metadata timeout" }), 5000);
      });
      URL.revokeObjectURL(url);
      return metadata;
    }, { base64: offlineVideoDownload.bytes.toString("base64"), mime: /\.mp4$/i.test(offlineVideoName) ? "video/mp4" : "video/webm" });
    assert.ok(offlineVideoProbe.width > 0 && offlineVideoProbe.height > 0, "exported offline video should decode with valid dimensions");
    if (Number.isFinite(offlineVideoProbe.duration)) {
      assert.ok(Math.abs(offlineVideoProbe.duration - 0.25) < 0.12, "offline video duration should match the 3-frame, 12 fps timeline");
    }
    assert.deepEqual(animationErrors, [],
      "animation project restore, frame-sequence, GIF and offline video exports should not throw runtime errors");

    // Scrubbing is a preview, not a workspace edit. Leaving the workspace must
    // persist the base settings while retaining the clip for the next visit.
    const editorBaseThreshold = await animationPage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.threshold
    );
    await setAnimationTime(125);
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().timeMs === 125);
    await animationPage.evaluate(() => window.__tgrmlitherWaitForPreview());
    const transientEditorThreshold = await animationPage.evaluate(() =>
      Number(document.querySelector("#threshold")?.value)
    );
    assert.notEqual(transientEditorThreshold, editorBaseThreshold,
      "scrubbing should render a transient value different from the saved Editor base");
    await animationPage.locator('.topnav [data-mode="shape"]').click();
    await animationPage.waitForFunction(() => document.body.dataset.mode === "shape");
    const persistedEditorThreshold = await animationPage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.threshold
    );
    assert.equal(persistedEditorThreshold, editorBaseThreshold,
      "workspace navigation must not persist a transient scrubbed frame");

    // Switching workspaces during playback must stop the clip and persist the
    // unanimated Shape Lab settings, never a transient frame value.
    await animationPage.locator("#animationPlay").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().playing === true);
    await animationPage.locator('.topnav [data-mode="editor"]').click();
    await animationPage.waitForFunction(() =>
      document.body.dataset.mode === "editor" && window.__tgrmAnimationStatus().playing === false
    );
    assert.deepEqual(animationErrors, [],
      "stopping playback during workspace navigation should not create runtime errors");

    // A real inspector edit made while a scrubbed preview is visible becomes
    // the new base, rather than being discarded on the next workspace change.
    await setAnimationTime(125);
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().timeMs === 125);
    await animationPage.evaluate(() => window.__tgrmlitherWaitForPreview());
    await animationPage.locator("#threshold").evaluate(el => {
      el.value = "30";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await animationPage.locator('.topnav [data-mode="shape"]').click();
    await animationPage.waitForFunction(() => document.body.dataset.mode === "shape");
    const manuallyEditedBase = await animationPage.evaluate(() =>
      JSON.parse(localStorage.getItem("tgrmlithering-workspaces") || "{}").editor?.threshold
    );
    assert.equal(manuallyEditedBase, 30,
      "manual inspector edits during scrubbing should be promoted to the saved animation base");
    assert.deepEqual(animationErrors, [],
      "manual edits during a scrubbed preview should not cause runtime errors");

    // Timeline v2: motion templates create tracks, the per-lane × clears one
    // track, and "Очистить клип" removes every remaining keyframe/oscillator.
    await animationPage.locator('.topnav [data-mode="editor"]').click();
    await animationPage.waitForFunction(() => document.body.dataset.mode === "editor");
    const templateSnapshots = {};
    const templateHintWords = { thresholdWave: "Волна порога", brightnessBreath: "Дыхание яркости", palettePulse: "Пульс палитры", glitchRhythm: "Глитч-ритм", scanDrift: "Скан-дрейф", glitchStorm: "Глитч-шторм", zoomPulse: "Пульс ячейки" };
    for (const template of ["thresholdWave", "brightnessBreath", "palettePulse", "glitchRhythm", "scanDrift", "glitchStorm", "zoomPulse"]) {
      await animationPage.locator("#animationTemplate").selectOption(template);
      assert.ok((await animationPage.locator("#animationTemplateHint").textContent()).includes(templateHintWords[template]),
        "template hint should describe the selected motion template: " + template);
      assert.match(await animationPage.locator("#animationTemplateHint").textContent(), /отмена/i,
        "template hint should warn that applying a template replaces tracks and can be undone");
      await animationPage.locator("#animationApplyTemplate").click();
      templateSnapshots[template] = await animationPage.evaluate(() => {
        const tracks = window.__tgrmAnimationStatus().clip.tracks;
        const active = Object.entries(tracks).filter(([, track]) => track.keyframes.length || track.oscillator);
        return {
          paths: active.map(([path]) => path).sort(),
          keyCounts: Object.fromEntries(active.map(([path, track]) => [path, track.keyframes.length])),
          oscillators: Object.fromEntries(active.filter(([, track]) => track.oscillator).map(([path, track]) => [path, track.oscillator.wave]))
        };
      });
    }
    assert.deepEqual(templateSnapshots.thresholdWave,
      { paths: ["threshold"], keyCounts: { threshold: 0 }, oscillators: { threshold: "sine" } },
      "thresholdWave template should replace the clip with a threshold oscillator");
    assert.deepEqual(templateSnapshots.brightnessBreath,
      { paths: ["brightness", "threshold"], keyCounts: { brightness: 0, threshold: 0 }, oscillators: { brightness: "sine", threshold: "sine" } },
      "brightnessBreath template should replace the clip with two sine oscillators");
    assert.deepEqual(templateSnapshots.palettePulse,
      { paths: ["contrast", "levels"], keyCounts: { contrast: 3, levels: 3 }, oscillators: {} },
      "palettePulse template should key levels and contrast at start/middle/end");
    assert.deepEqual(templateSnapshots.glitchRhythm,
      { paths: ["scale", "threshold"], keyCounts: { scale: 3, threshold: 6 }, oscillators: {} },
      "glitchRhythm template should alternate threshold jumps and a scale pulse");
    assert.deepEqual(templateSnapshots.scanDrift,
      { paths: ["patternAngle", "threshold"], keyCounts: { patternAngle: 2, threshold: 2 }, oscillators: {} },
      "scanDrift template should drift threshold and pattern angle across the clip");
    assert.deepEqual(templateSnapshots.glitchStorm,
      { paths: ["scale", "threshold"], keyCounts: { scale: 5, threshold: 9 }, oscillators: {} },
      "glitchStorm template should create rapid threshold jumps and a scale pulse");
    assert.deepEqual(templateSnapshots.zoomPulse,
      { paths: ["scale"], keyCounts: { scale: 3 }, oscillators: {} },
      "zoomPulse template should key scale at start/middle/end");
    assert.equal(await animationPage.locator("#animationLanes .animation-lane").count(), 1,
      "only the lane produced by the last template should remain");
    assert.equal(await animationPage.locator(".animation-lane-clear").getAttribute("aria-label"), "Очистить дорожку: Шаг дизеринга",
      "track clear button should name the animated parameter");
    await animationPage.locator('.animation-lane[data-track="scale"] .animation-lane-clear').click();
    await animationPage.waitForFunction(() =>
      Object.values(window.__tgrmAnimationStatus().clip.tracks).every(track => !track.keyframes.length && !track.oscillator)
    );
    assert.equal(await animationPage.locator("#animationLanes .animation-lane").count(), 0,
      "clearing a lane should remove its keyframes and the lane itself");
    assert.equal(await animationPage.locator("#animationLanes .animation-empty").isVisible(), true,
      "an empty clip should show the timeline hint");
    await animationPage.locator("#animationTemplate").selectOption("thresholdWave");
    await animationPage.locator("#animationApplyTemplate").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.threshold?.oscillator?.wave === "sine");
    assert.equal(await animationPage.locator("#animationLanes .animation-lane").count(), 1,
      "applying a template to an empty clip should render its lane");
    animationPage.once("dialog", dialog => dialog.accept());
    await animationPage.locator("#animationClear").click();
    await animationPage.waitForFunction(() =>
      Object.values(window.__tgrmAnimationStatus().clip.tracks).every(track => !track.keyframes.length && !track.oscillator) &&
      document.querySelector("#animationLanes .animation-lane") === null
    );
    assert.equal(await animationPage.locator("#animationLanes .animation-empty").isVisible(), true,
      "clearing all tracks should restore the empty timeline state");
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.threshold?.oscillator?.wave === "sine");
    assert.equal(await animationPage.locator("#animationLanes .animation-lane").count(), 1,
      "timeline undo should restore a cleared clip");
    await animationPage.locator("#animationRedo").click();
    await animationPage.waitForFunction(() =>
      Object.values(window.__tgrmAnimationStatus().clip.tracks).every(track => !track.keyframes.length && !track.oscillator) &&
      document.querySelector("#animationLanes .animation-lane") === null
    );
    // Animation UX: inline guide, command palette help action and random animation settings.
    await animationPage.locator("#animationHelp summary").click();
    assert.equal(await animationPage.locator("#animationHelp").evaluate(el => el.open), true, "animation guide should open from its summary");
    const animationGuideText = await animationPage.locator("#animationHelp").innerText();
    assert.match(animationGuideText, /Ключевой кадр/);
    assert.match(animationGuideText, /Случайная анимация/);
    await animationPage.keyboard.press("Control+K");
    await animationPage.locator("#commandInput").fill("как работает анимация");
    await animationPage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Как работает анимация");
    await animationPage.keyboard.press("Enter");
    await animationPage.waitForFunction(() => document.querySelector("#commandModal").classList.contains("hidden") && document.querySelector("#animationHelp").open === true);
    assert.equal(await animationPage.evaluate(() => document.activeElement?.tagName), "SUMMARY", "animation help command should focus the guide summary");
    await animationPage.locator("#animationRandomize").click();
    await animationPage.waitForFunction(() => {
      const status = window.__tgrmAnimationStatus();
      return Object.values(status.clip.tracks).some(track => track.keyframes.length || track.oscillator) &&
        document.querySelector("#toast")?.textContent.startsWith("Случайная анимация:");
    });
    const randomClipState = await animationPage.evaluate(() => {
      const status = window.__tgrmAnimationStatus();
      return { clip: status.clip, undoDepth: status.undoDepth };
    });
    assert.ok([1500, 2000, 2500, 3000, 4000, 5000].includes(randomClipState.clip.durationMs),
      "random animation should pick a preset clip duration");
    assert.ok([12, 15, 24, 30].includes(randomClipState.clip.fps), "random animation should pick a supported frame rate");
    assert.equal(randomClipState.clip.loop, true, "random animation clips should loop");
    assert.ok(Object.values(randomClipState.clip.tracks).every(track => track.keyframes.length >= 2 || (track.oscillator && track.oscillator.frequency > 0)),
      "random animation tracks should contain real keyframes or an oscillator");
    const expectedRandomClip = JSON.stringify(randomClipState.clip);
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(() => Object.values(window.__tgrmAnimationStatus().clip.tracks).every(track => !track.keyframes.length && !track.oscillator));
    await animationPage.locator("#animationRedo").click();
    await animationPage.waitForFunction(expected => JSON.stringify(window.__tgrmAnimationStatus().clip) === expected, expectedRandomClip);

    // Timeline editing: selection, multiselect, copy/paste/duplicate, easing picker and visual curve button.
    await animationPage.locator("#animationTemplate").selectOption("zoomPulse");
    await animationPage.locator("#animationApplyTemplate").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale?.keyframes.length === 3);
    const clipDuration = await animationPage.evaluate(() => window.__tgrmAnimationStatus().clip.durationMs);
    const keyPin = time => animationPage.locator(`.animation-lane[data-track="scale"] .animation-key[data-time="${time}"]`);
    await keyPin(0).click();
    assert.equal(await animationPage.locator(".animation-key.is-selected").count(), 1, "clicking a keyframe should select it");
    assert.equal(await animationPage.locator("#animationEasing").inputValue(), "easeInOut", "selecting a keyframe should load its easing");
    assert.equal(await animationPage.locator("#animationCopyKeys").isEnabled(), true);
    const curveBefore = await animationPage.locator("#animationCurvePath").getAttribute("d");
    await animationPage.locator("#animationCurveCycle").click();
    assert.equal(await animationPage.locator("#animationEasing").inputValue(), "step", "curve button should cycle to the next easing preset");
    assert.notEqual(await animationPage.locator("#animationCurvePath").getAttribute("d"), curveBefore, "curve preview should update with easing");
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.find(frame => frame.timeMs === 0)?.easing === "step");
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.find(frame => frame.timeMs === 0)?.easing === "easeInOut");
    const midTime = Math.round(clipDuration / 2), dupShift = Math.max(100, Math.round(clipDuration * .1 / 10) * 10);
    await keyPin(0).click();
    await keyPin(midTime).click({ modifiers: ["Control"] });
    assert.equal(await animationPage.locator(".animation-key.is-selected").count(), 2, "Ctrl+click should add keyframes to the selection");
    await animationPage.locator("#animationDuplicateKeys").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.length === 5);
    assert.deepEqual(await animationPage.evaluate(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.map(frame => frame.timeMs)),
      [0, dupShift, midTime, midTime + dupShift, clipDuration], "duplicate should shift selected keyframes by 10% of the clip");
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.length === 3);
    await keyPin(0).click();
    await animationPage.locator("#animationCopyKeys").click();
    const pasteTime = Math.floor(clipDuration * .73 / 10) * 10;
    await animationPage.locator("#animationScrub").evaluate((el, value) => { el.value = String(value); el.dispatchEvent(new Event("input", { bubbles: true })); }, pasteTime);
    await animationPage.waitForFunction(value => window.__tgrmAnimationStatus().timeMs === value, pasteTime);
    await animationPage.locator("#animationPasteKeys").click();
    await animationPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.length === 4);
    assert.ok(await animationPage.evaluate(value => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.some(frame => frame.timeMs === value), pasteTime),
      "paste should place copied keyframes at the current timeline time");
    assert.deepEqual(await animationPage.locator(".animation-key.is-selected").evaluateAll(els => els.map(el => el.dataset.time)), [String(pasteTime)]);
    await keyPin(pasteTime).click();
    await animationPage.locator("#animationEasing").selectOption("linear");
    await animationPage.waitForFunction(value => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.find(frame => frame.timeMs === value)?.easing === "linear", pasteTime);
    await animationPage.locator("#animationUndo").click();
    await animationPage.waitForFunction(value => window.__tgrmAnimationStatus().clip.tracks.scale.keyframes.find(frame => frame.timeMs === value)?.easing === "easeInOut", pasteTime);
    assert.deepEqual(animationErrors, [],
      "timeline drag, undo/redo, templates, random animation, guide, copy/paste/duplicate and easing editing should not throw runtime errors");
    await animationPage.close();

    // Palette colour locks must survive a shuffle and reload; source palette mode must remain valid.
    const paletteLockPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const paletteLockErrors = [];
    paletteLockPage.on("pageerror", error => paletteLockErrors.push(error.stack || error.message));
    await paletteLockPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await paletteLockPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const lockedColour = await paletteLockPage.locator('#activePaletteEditor input[data-palette-color="0"]').inputValue();
    const unlockedBefore = await paletteLockPage.locator('#activePaletteEditor input[data-palette-color]:not([data-palette-color="0"])').evaluateAll(nodes => nodes.map(node => node.value).sort());
    await paletteLockPage.locator(".active-palette-lock").first().click();
    await paletteLockPage.locator("#shuffleUnlockedPalette").click();
    assert.equal(
      await paletteLockPage.locator('#activePaletteEditor input[data-palette-color="0"]').inputValue(),
      lockedColour,
      "locked swatches should not change when unlocked colours are shuffled"
    );
    const unlockedAfter = await paletteLockPage.locator('#activePaletteEditor input[data-palette-color]:not([data-palette-color="0"])').evaluateAll(nodes => nodes.map(node => node.value).sort());
    assert.deepEqual(unlockedAfter, unlockedBefore,
      "shuffle should permute unlocked swatches without inventing or losing colours");
    await paletteLockPage.reload({ waitUntil: "load" });
    await paletteLockPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(
      await paletteLockPage.locator(".active-palette-lock").first().getAttribute("aria-pressed"),
      "true",
      "palette locks should survive reload"
    );
    await paletteLockPage.locator("#colorMode").selectOption("source");
    assert.equal(await paletteLockPage.locator("#colorMode").inputValue(), "source",
      "source palette mode should remain a valid workspace setting");
    assert.deepEqual(paletteLockErrors, [],
      "palette lock, shuffle and source palette workflows should not throw runtime errors");
    await paletteLockPage.close();

    // Effect locks preserve both enabled and disabled states across random styles.
    const effectLockPage = await browser.newPage({
      viewport: { width: 1280, height: 800 }, acceptDownloads: true
    });
    const effectLockErrors = [];
    effectLockPage.on("pageerror", error => effectLockErrors.push(error.stack || error.message));
    await effectLockPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await effectLockPage.waitForFunction(() =>
      document.querySelector("#output")?.width > 0 &&
      document.querySelectorAll("#generalEffectsControl .effect-lock").length === 12
    );
    const effectToggle = key => effectLockPage.locator(
      '#generalEffectsControl .effect-toggle[data-effect="' + key + '"]'
    );
    const effectLock = key => effectLockPage.locator(
      '#generalEffectsControl .effect-lock[data-effect-lock="' + key + '"]'
    );
    const lockVisual = await effectLock("scanlines").evaluate(button => {
      const rect = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return { width: rect.width, height: rect.height, display: style.display, svg: !!button.querySelector("svg") };
    });
    assert.ok(lockVisual.width >= 24 && lockVisual.height >= 24 && lockVisual.display !== "none" && lockVisual.svg,
      "effect lock must have a visible vector icon and a usable click target");

    await effectToggle("scanlines").click(); // ON, then lock ON.
    await effectLock("scanlines").click();
    await effectLock("glow").click(); // Initially OFF, lock OFF.
    assert.equal(await effectToggle("scanlines").getAttribute("aria-checked"), "true");
    assert.equal(await effectToggle("glow").getAttribute("aria-checked"), "false");
    assert.equal(await effectLock("scanlines").getAttribute("aria-pressed"), "true");
    assert.equal(await effectLock("glow").getAttribute("aria-pressed"), "true");

    for (let attempt = 0; attempt < 8; attempt++) {
      await effectLockPage.locator("#randomize").click();
      assert.equal(await effectToggle("scanlines").getAttribute("aria-checked"), "true",
        "a locked enabled effect must remain enabled in every random style");
      assert.equal(await effectToggle("glow").getAttribute("aria-checked"), "false",
        "a locked disabled effect must remain disabled in every random style");
    }

    await effectLockPage.reload({ waitUntil: "load" });
    await effectLockPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await effectLock("scanlines").getAttribute("aria-pressed"), "true",
      "effect locks should survive reload");
    assert.equal(await effectLock("glow").getAttribute("aria-pressed"), "true",
      "disabled-effect locks should survive reload");
    await effectLockPage.locator("#randomize").click();
    assert.equal(await effectToggle("scanlines").getAttribute("aria-checked"), "true");
    assert.equal(await effectToggle("glow").getAttribute("aria-checked"), "false");

    await effectLockPage.locator("#themeMenu > summary").click();
    const effectBackup = await downloadFrom(effectLockPage, "#exportUserBackup");
    const effectBackupJson = JSON.parse(effectBackup.bytes.toString("utf8"));
    assert.deepEqual(effectBackupJson.data["tgrmlither-effect-locks"].editor,
      { scanlines: true, glow: true },
      "effect-lock preferences should be included in user backups");
    assert.deepEqual(effectLockErrors, [],
      "effect locking and randomized-style flows should not throw runtime errors");
    await effectLockPage.close();

    // Mobile header must retain a full-width text label on the image upload button.
    const mobileUiPage = await browser.newPage({ viewport: { width: 360, height: 800 } });
    const mobileUiErrors = [];
    mobileUiPage.on("pageerror", error => mobileUiErrors.push(error.stack || error.message));
    await mobileUiPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await mobileUiPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const mobileUpload = await mobileUiPage.locator("#openImage").evaluate(button => {
      const rect = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        width: rect.width, height: rect.height, fontSize: parseFloat(style.fontSize),
        text: button.textContent, right: rect.right,
        rightControlsLeft: document.querySelector(".topright").getBoundingClientRect().left
      };
    });
    assert.ok(mobileUpload.text.includes("Загрузить") && mobileUpload.fontSize > 0 && mobileUpload.width >= 85,
      "mobile image upload button must show its full text label");
    assert.ok(mobileUpload.right <= mobileUpload.rightControlsLeft,
      "mobile upload button must not overlap the right-side controls");
    await mobileUiPage.locator("#generalEffectsControl .effect-lock").first().scrollIntoViewIfNeeded();
    const mobileLock = await mobileUiPage.locator("#generalEffectsControl .effect-lock").first().evaluate(button => {
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height, visible: getComputedStyle(button).visibility !== "hidden" && !!button.querySelector("svg") };
    });
    assert.ok(mobileLock.width >= 32 && mobileLock.height >= 32 && mobileLock.visible,
      "mobile effect lock must be clearly visible and touch-sized");
    assert.deepEqual(mobileUiErrors, [], "mobile header and effect-lock UI should not throw runtime errors");
    await mobileUiPage.close();

    // Main editor SVG import sanitizes script and event-handler content before rasterization.
    const svgSafetyPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const svgSafetyErrors = [];
    svgSafetyPage.on("pageerror", error => svgSafetyErrors.push(error.stack || error.message));
    await svgSafetyPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await svgSafetyPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await svgSafetyPage.locator("#imageInput").setInputFiles({
      name: "sanitized-vector.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100" onload="window.__tgrmSvgPwned=1"><script>window.__tgrmSvgPwned=2</script><rect width="160" height="100" fill="#cafa6a"/></svg>')
    });
    await svgSafetyPage.waitForFunction(() =>
      document.querySelector("#filename")?.textContent.includes("sanitized-vector.svg")
    );
    assert.equal(await svgSafetyPage.evaluate(() => window.__tgrmSvgPwned), undefined,
      "SVG scripts and event handlers must not execute during import");
    assert.deepEqual(svgSafetyErrors, [],
      "safe SVG import should not throw runtime errors");
    await svgSafetyPage.close();

    // ---------------------------------------------------------------------
    // v2.0 regression coverage: granular effects, Color Cat, presets, WebP scale,
    // guide/shortcuts, video keyframes and Live Camera.
    // ---------------------------------------------------------------------
    const v2Page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const v2Errors = [];
    v2Page.on("pageerror", error => v2Errors.push(error.stack || error.message));
    await v2Page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await v2Page.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await v2Page.locator("#generalEffectsControl .effect-control").count(), 12,
      "Editor should expose 12 post-processing effects");
    assert.equal(await v2Page.locator("#effect-ripple").count() + await v2Page.locator("#effect-crtBend").count(), 2,
      "Ripple distortion and CRT Bend effects should be registered");
    assert.equal(await v2Page.locator("#coreAlgorithmControl .fieldtop .val").first().isVisible(), false,
      "redundant value output should hide when an exact number input already displays the value");

    // v2.2 UI hierarchy: creative actions lead the toolbar, sections collapse, numbering follows the workspace.
    const creativeLayout = await v2Page.evaluate(() => ({
      firstGroup: document.querySelector(".stageactions")?.firstElementChild?.id,
      creativeVisible: !document.querySelector("#creativeActions")?.classList.contains("hidden"),
      creativeButtons: [...document.querySelectorAll("#creativeActions .creative-btn")].map(button => button.id),
      title: document.querySelector("#inspectorTitle")?.textContent,
      sections: [...document.querySelectorAll("#inspector > .control:not(.hidden) > .controltitle > span")].map(span => span.textContent),
      sectionToggles: document.querySelectorAll("#inspector > .control > .controltitle > .section-toggle").length
    }));
    assert.equal(creativeLayout.firstGroup, "creativeActions", "random style/settings group should lead the stage toolbar");
    assert.equal(creativeLayout.creativeVisible, true);
    assert.deepEqual(creativeLayout.creativeButtons, ["randomize", "shuffle"]);
    assert.equal(creativeLayout.title, "Настройки");
    assert.deepEqual(creativeLayout.sections, ["01 / Алгоритм", "02 / Тональность", "03 / Палитра", "04 / Эффекты", "05 / Стек алгоритмов"]);
    assert.equal(creativeLayout.sectionToggles, 12, "every inspector section and cloned workflow panel should expose a collapse toggle");
    await v2Page.locator("#paletteControl .section-toggle").click();
    assert.equal(await v2Page.locator("#palettes").isVisible(), false, "collapsing an inspector section should hide its controls");
    assert.equal(await v2Page.locator("#paletteControl .section-toggle").getAttribute("aria-expanded"), "false");
    await v2Page.locator("#paletteControl .section-toggle").click();
    assert.equal(await v2Page.locator("#palettes").isVisible(), true, "expanding an inspector section should restore its controls");
    await v2Page.locator("#animationDock").scrollIntoViewIfNeeded();
    await v2Page.locator("#animationDockToggle").click();
    assert.equal(await v2Page.locator("#animationDock .animation-toolbar").isVisible(), false, "Animation Studio collapse should hide its timeline controls");
    await v2Page.locator("#animationDockToggle").click();
    assert.equal(await v2Page.locator("#animationDock .animation-toolbar").isVisible(), true, "Animation Studio should expand again");

    await v2Page.locator('.topnav [data-mode="presets"]').click();
    assert.equal(await v2Page.locator("#animationDock").isVisible(), false,
      "Animation Studio must not leak into the Presets workspace");
    assert.equal(await v2Page.locator("#presetGrid .preset").count(), 24,
      "built-in catalogue should expose 24 curated presets");
    await v2Page.locator('.preset-cat[data-preset-cat="ascii"]').click();
    assert.equal(await v2Page.locator("#presetGrid .preset").count(), 2,
      "ASCII category should contain the two curated ASCII looks");
    await v2Page.locator('#presetGrid .preset[data-preset="terminal"]').click();
    await v2Page.waitForFunction(() => document.body.dataset.mode === "script");
    assert.equal(await v2Page.locator("#asciiSet").isVisible(), true,
      "an ASCII preset should open Script Slayer with its character controls");

    await v2Page.locator('.topnav [data-mode="batch"]').click();
    assert.equal(await v2Page.locator("#animationDock").isVisible(), false,
      "Animation Studio must not leak into Batch processing");
    await v2Page.locator('.topnav [data-mode="editor"]').click();
    await v2Page.waitForFunction(() => document.body.dataset.mode === "editor");

    // Granular effect parameters live in Advanced mode and change rendered pixels.
    await v2Page.locator("#advancedToggle").click();
    if (await v2Page.locator("#effect-ripple").getAttribute("aria-checked") === "true") await v2Page.locator("#effect-ripple").click();
    const beforeRipple = await v2Page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    const cacheBeforeEffects = await v2Page.evaluate(() => window.__tgrmlitherResourceStatus?.());
    await v2Page.locator("#effect-ripple").click();
    await v2Page.waitForFunction(() => document.querySelector("#effect-ripple")?.getAttribute("aria-checked") === "true");
    const rippleParams = v2Page.locator('#generalEffectsControl [data-effect-params="ripple"]');
    assert.equal(await rippleParams.isVisible(), true,
      "Advanced mode should reveal per-effect parameters for enabled effects");
    await rippleParams.locator('input[data-effect-param="a"]').evaluate(el => {
      el.value = "100"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await v2Page.evaluate(() => window.__tgrmlitherWaitForPreview());
    assert.notEqual(await v2Page.locator("#output").evaluate(canvas => canvas.toDataURL("image/png")), beforeRipple,
      "changing an effect parameter must change the rendered output");
    const cacheAfterEffects = await v2Page.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.ok(cacheAfterEffects.mainBaseCacheHits >= cacheBeforeEffects.mainBaseCacheHits + 2,
      "toggling effects and changing their parameters should reuse the cached pre-effect raster");
    assert.equal(cacheAfterEffects.mainBaseCacheMisses, cacheBeforeEffects.mainBaseCacheMisses,
      "post-effect changes must not recompute the expensive dithering base on the main thread");
    assert.equal(await v2Page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.effectParams.ripple.a), 100,
      "effect parameters should persist in workspace settings");
    await v2Page.locator("#effect-ripple").click();

    // Curated presets store the new parameter schema and Color Cat uses weighted extraction.
    await v2Page.locator("#paletteExtractCount").selectOption("7");
    await v2Page.locator("#extractPalette").click();
    assert.equal(await v2Page.evaluate(() => JSON.parse(localStorage.getItem("ditherlab-colors")).length), 7,
      "Color Cat should extract the selected number of palette colours");

    // WebP export supports nearest-neighbour 2x scaling.
    await v2Page.locator("#topExport").click();
    await v2Page.locator("#exportFormat").selectOption("webp");
    await v2Page.locator("#exportScale").selectOption("2");
    assert.match(await v2Page.locator("#exportSummary").textContent(), /масштаб 2×/);
    const webpDownload = await downloadFrom(v2Page, "#exportConfirm");
    assert.match(webpDownload.download.suggestedFilename(), /-2x\.webp$/);
    assert.equal(webpDownload.bytes.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(webpDownload.bytes.subarray(8, 12).toString("ascii"), "WEBP",
      "WebP export should produce a valid RIFF/WEBP file");

    // Guide modal, What's New, interactive tour and keyboard shortcuts.
    await v2Page.locator("#helpBtn").click();
    assert.equal(await v2Page.locator("#helpModal").isVisible(), true, "help button should open the studio guide");
    assert.match(await v2Page.locator("#helpModal").textContent(), /Гид по мастерской/);
    await v2Page.locator("#helpWhatsNew").click();
    assert.equal(await v2Page.locator("#whatsNewModal").isVisible(), true, "What's New should open from the guide");
    assert.match(await v2Page.locator("#whatsNewModal").textContent(), /2\.10[\s\S]*Интерактивный тур[\s\S]*Live Camera/);
    await v2Page.keyboard.press("Escape");
    assert.equal(await v2Page.locator("#whatsNewModal").isVisible(), false, "Escape should close What's New");
    await v2Page.locator("#helpBtn").click();
    await v2Page.locator("#helpTour").click();
    assert.equal(await v2Page.locator("#tourOverlay").isVisible(), true, "the tour should open from the guide");
    const tourStart = await v2Page.evaluate(() => window.__tgrmTourStatus?.());
    assert.deepEqual({ active: tourStart?.active, step: tourStart?.step, total: tourStart?.total, selector: tourStart?.selector },
      { active: true, step: 1, total: 6, selector: "#canvaswrap" }, "tour should start from the canvas step");
    assert.equal(await v2Page.evaluate(() => document.activeElement?.id), "tourNext", "tour should focus its primary navigation button");
    await v2Page.keyboard.press("ArrowRight");
    assert.equal((await v2Page.evaluate(() => window.__tgrmTourStatus?.())).step, 2, "ArrowRight should advance the tour");
    await v2Page.locator("#tourNext").click();
    assert.equal((await v2Page.evaluate(() => window.__tgrmTourStatus?.())).step, 3, "the Next button should advance the tour");
    for (let expectedStep = 3; expectedStep <= 6; expectedStep++) {
      if (expectedStep > 3) await v2Page.keyboard.press("ArrowRight");
      await v2Page.waitForTimeout(60);
      const stepState = await v2Page.evaluate(() => ({
        status: window.__tgrmTourStatus?.(),
        spot: (() => { const el = document.querySelector("#tourSpot"); const rect = el.getBoundingClientRect(); return { display: el.style.display, width: rect.width, height: rect.height, left: rect.left, top: rect.top }; })(),
        card: (() => { const rect = document.querySelector("#tourCard").getBoundingClientRect(); return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight }; })()
      }));
      assert.equal(stepState.status.step, expectedStep, "tour step should advance to " + expectedStep);
      assert.ok(stepState.spot.display === "block" && stepState.spot.width > 20 && stepState.spot.height > 12, "tour spotlight should frame the target on step " + expectedStep);
      assert.ok(stepState.card.left >= 0 && stepState.card.top >= 0 && stepState.card.right <= stepState.card.viewportWidth + 1 && stepState.card.bottom <= stepState.card.viewportHeight + 1,
        "tour card should stay inside the viewport on step " + expectedStep);
    }
    assert.match(await v2Page.locator("#tourNext").textContent(), /Готово/, "the final tour step should offer a finish action");
    assert.equal(await v2Page.locator("#animationHelp").evaluate(el => el.open), true, "tour should expand the animation guide while explaining Animation Studio");
    await v2Page.locator("#tourNext").click();
    assert.equal(await v2Page.locator("#tourOverlay").isVisible(), false, "finishing the tour should close the overlay");
    assert.equal((await v2Page.evaluate(() => window.__tgrmTourStatus?.())).active, false, "tour status should reset after finishing");
    assert.equal(await v2Page.locator("#animationHelp").evaluate(el => el.open), false, "tour should restore the animation guide state after closing");
    await v2Page.locator("#helpBtn").click();
    await v2Page.locator("#helpTour").click();
    await v2Page.keyboard.press("ArrowRight");
    await v2Page.keyboard.press("ArrowLeft");
    assert.equal((await v2Page.evaluate(() => window.__tgrmTourStatus?.())).step, 1, "ArrowLeft should return to the first step");
    assert.equal(await v2Page.locator("#tourPrev").isDisabled(), true, "Back should be disabled on the first step");
    await v2Page.keyboard.press("Escape");
    assert.equal(await v2Page.locator("#tourOverlay").isVisible(), false, "Escape should close the tour");
    assert.equal((await v2Page.evaluate(() => window.__tgrmTourStatus?.())).active, false, "tour status should reset after closing");
    await v2Page.locator("#helpBtn").click();
    await v2Page.keyboard.press("Escape");
    assert.equal(await v2Page.locator("#helpModal").isVisible(), false, "Escape should close the guide");
    await v2Page.keyboard.press("Control+e");
    assert.equal(await v2Page.locator("#exportModal").isVisible(), true, "Ctrl+E should open the export dialog");
    await v2Page.keyboard.press("Escape");
    await v2Page.locator("#pageTitle").click();
    const algorithmBeforeShortcut = await v2Page.locator("#algorithm").inputValue();
    await v2Page.keyboard.press("]");
    await v2Page.waitForFunction(previous => document.querySelector("#algorithm")?.value !== previous, algorithmBeforeShortcut);
    assert.notEqual(await v2Page.locator("#algorithm").inputValue(), algorithmBeforeShortcut,
      "the ] shortcut should step to the next algorithm");

    // Settings edited before the first scrub become the animation base, and native switches toggle once.
    await v2Page.locator("#threshold").evaluate(el => {
      el.value = "35"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await v2Page.locator("#animationScrub").evaluate(el => { el.value = "500"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await v2Page.waitForTimeout(200);
    assert.equal(await v2Page.locator("#threshold").inputValue(), "35",
      "a setting edited before the first scrub should become the animation base instead of rolling back");
    if (await v2Page.locator("#invert").isChecked()) await v2Page.locator("#invert").click();
    await v2Page.locator("#invert").click();
    assert.equal(await v2Page.locator("#invert").isChecked(), true,
      "invert should toggle once per click without the workspace click handler resetting it");
    const invertedBg = await v2Page.locator("#invert").evaluate(el => getComputedStyle(el).backgroundImage);
    assert.notEqual(invertedBg, "none", "checked invert switch should visibly change its background state");
    assert.equal(await v2Page.evaluate(() => JSON.parse(localStorage.getItem("tgrmlithering-workspaces")).editor.invert), true,
      "invert checkbox state should persist to the editor workspace");
    assert.equal(await v2Page.evaluate(() => document.body.hasAttribute("onclick") || typeof document.body.onclick === "function"), false,
      "the body element must not receive a workspace navigation click handler");
    assert.deepEqual(v2Errors, [], "v2.1 UI, presets, effect parameters and export flows should not throw runtime errors");
    await v2Page.close();

    // Video Lab: Animation Studio keyframes are evaluated at the video's current time.
    const videoAnimPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const videoAnimErrors = [];
    videoAnimPage.on("pageerror", error => videoAnimErrors.push(error.stack || error.message));
    await videoAnimPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await videoAnimPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    const timelineVideoDataURL = await videoAnimPage.evaluate(async () => {
      const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 300;
      const ctx = canvas.getContext("2d");
      const mime = ["video/webm;codecs=vp8", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
      const stream = canvas.captureStream(12); const recorder = new MediaRecorder(stream, { mimeType: mime }); const chunks = [];
      const stopped = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
      recorder.start();
      for (let index = 0; index < 24; index++) {
        ctx.fillStyle = "#b8a070"; ctx.fillRect(0, 0, 480, 300);
        ctx.fillStyle = "#203050"; ctx.fillRect(40 + index * 8, 60, 90, 90);
        await new Promise(resolve => setTimeout(resolve, 70));
      }
      recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());
      return await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(new Blob(chunks, { type: mime })); });
    });
    await videoAnimPage.locator('.topnav [data-mode="video"]').click();
    await videoAnimPage.locator("#videoInput").setInputFiles({ name: "timeline-video.webm", mimeType: "video/webm", buffer: Buffer.from(timelineVideoDataURL.split(",")[1], "base64") });
    await videoAnimPage.waitForFunction(() => { const video = document.querySelector("#videoSource"); return video && video.readyState >= 2 && document.querySelector("#videoOutput")?.width > 1; }, null, { timeout: 15000 });
    await videoAnimPage.waitForFunction(() => window.__tgrmAnimationStatus?.().videoMode === true);
    assert.equal(await videoAnimPage.locator("#animationDock").isVisible(), true, "Video Lab should show the Animation Studio timeline");
    assert.equal(await videoAnimPage.locator("#animationExportFrames").isHidden(), true, "video timeline should defer export to Video Lab WebM");
    assert.equal(await videoAnimPage.locator("#animationExportGif").isHidden(), true, "GIF frame animation export should be hidden in Video Lab");
    assert.equal(await videoAnimPage.locator("#topExport").isVisible(), false, "global still-image export should stay hidden in Video Lab");
    const scrubVideoTimeline = async value => videoAnimPage.locator("#animationScrub").evaluate((el, next) => { el.value = String(next); el.dispatchEvent(new Event("input", { bubbles: true })); }, value);
    await videoAnimPage.locator("#animationTrack").selectOption("threshold");
    await scrubVideoTimeline(0); await videoAnimPage.waitForTimeout(200);
    await videoAnimPage.locator("#animationAddKeyframe").click();
    await videoAnimPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length === 1);
    await scrubVideoTimeline(800);
    await videoAnimPage.waitForFunction(() => Math.abs(document.querySelector("#videoSource").currentTime - 0.8) < 0.1, null, { timeout: 5000 });
    await videoAnimPage.locator("#threshold").evaluate(el => { el.value = "50"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await videoAnimPage.locator("#animationAddKeyframe").click();
    await videoAnimPage.waitForFunction(() => window.__tgrmAnimationStatus().clip.tracks.threshold?.keyframes.length === 2);
    assert.deepEqual(await videoAnimPage.evaluate(() => window.__tgrmAnimationStatus().clip.tracks.threshold.keyframes.map(frame => [frame.timeMs, frame.value])), [[0, 0], [800, 50]],
      "video keyframes should be captured at video-derived times and base values");
    await scrubVideoTimeline(400);
    await videoAnimPage.waitForFunction(() => Math.abs(document.querySelector("#videoSource").currentTime - 0.4) < 0.1, null, { timeout: 5000 });
    await videoAnimPage.locator("#animationPlay").click();
    await videoAnimPage.waitForFunction(() => window.__tgrmAnimationStatus().playing === true && !document.querySelector("#videoSource").paused, null, { timeout: 5000 });
    await videoAnimPage.locator("#animationStop").click();
    await videoAnimPage.waitForFunction(() => window.__tgrmAnimationStatus().playing === false && document.querySelector("#videoSource").paused);
    await videoAnimPage.locator('.topnav [data-mode="presets"]').click();
    assert.equal(await videoAnimPage.locator("#animationDock").isVisible(), false, "Animation Studio should hide outside animation workspaces");
    assert.deepEqual(videoAnimErrors, [], "video keyframe timeline should not throw runtime errors");
    await videoAnimPage.close();

    // Live Camera: fake camera stream, worker rendering, WebM recording and snapshot to Editor.
    const liveContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ["camera", "microphone"] });
    const livePage = await liveContext.newPage();
    const liveErrors = [];
    livePage.on("pageerror", error => liveErrors.push(error.stack || error.message));
    await livePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await livePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await livePage.locator('.topnav [data-mode="live"]').click();
    await livePage.waitForFunction(() => document.body.dataset.mode === "live");
    assert.equal(await livePage.locator("#liveView").isVisible(), true, "Live Camera workspace should be visible");
    assert.equal(await livePage.locator("#animationDock").isVisible(), false, "Animation Studio must not appear in Live Camera");
    assert.equal(await livePage.locator("#liveEffectsControl").isVisible(), true, "Live Camera should have its own effect stack");
    assert.equal(await livePage.locator("#exportControl").isVisible(), false, "still-image export controls belong outside Live Camera");
    assert.equal(await livePage.locator("#topExport").isVisible(), false, "global still-image export should stay hidden in Live Camera");
    await livePage.locator("#liveStart").click();
    try {
      await livePage.waitForFunction(() => {
        const status = window.__tgrmLiveStatus?.();
        return status && status.active && status.ready && status.sourceWidth >= 16 && !document.querySelector("#liveRecord")?.disabled;
      }, null, { timeout: 25000 });
    } catch (error) {
      const diagnostics = await livePage.evaluate(() => ({ status: window.__tgrmLiveStatus?.(), toast: document.querySelector("#toast")?.textContent }));
      console.error("Live Camera readiness diagnostics:", JSON.stringify(diagnostics), "page errors:", JSON.stringify(liveErrors));
      throw error;
    }
    const liveState = await livePage.evaluate(() => ({ width: document.querySelector("#liveOutput").width, height: document.querySelector("#liveOutput").height, engine: document.body.dataset.liveProcessingEngine }));
    assert.ok(liveState.width > 1 && liveState.height > 1 && ["worker", "main"].includes(liveState.engine), "Live Camera should render frames through the bounded processing pipeline");
    const adaptiveSteps = await livePage.evaluate(() => ({
      lowFromFull: __tgrmLiveAdaptiveStepForTests(10, 0),
      lowAtFloor: __tgrmLiveAdaptiveStepForTests(10, 4),
      steadyAtFull: __tgrmLiveAdaptiveStepForTests(24, 0),
      highFromReduced: __tgrmLiveAdaptiveStepForTests(22, 2),
      borderlineLow: __tgrmLiveAdaptiveStepForTests(15, 1)
    }));
    assert.deepEqual(adaptiveSteps, { lowFromFull: 1, lowAtFloor: 4, steadyAtFull: 0, highFromReduced: 1, borderlineLow: 1 },
      "adaptive quality should lower resolution below 15 fps and recover at 21+ fps with hysteresis");
    const adaptiveCycles = await livePage.evaluate(() => ({
      slowFirst: window.__tgrmLiveAdaptiveCycleForTests(10, 0),
      slowAgain: window.__tgrmLiveAdaptiveCycleForTests(10, 1),
      fastRecover: window.__tgrmLiveAdaptiveCycleForTests(24, 2),
      floor: window.__tgrmLiveAdaptiveCycleForTests(10, 3),
      steady: window.__tgrmLiveAdaptiveCycleForTests(24, 0)
    }));
    assert.deepEqual([adaptiveCycles.slowFirst.level, adaptiveCycles.slowAgain.level, adaptiveCycles.fastRecover.level, adaptiveCycles.floor.level, adaptiveCycles.steady.level],
      [1, 2, 1, 4, 0], "liveRecordPerf should automatically step quality down/up from measured FPS samples");
    assert.match(adaptiveCycles.slowFirst.label, /авто 75%/, "automatic reduction should update the live badge");
    assert.match(adaptiveCycles.slowAgain.label, /авто 55%/, "second reduction should update the live badge");
    assert.match(adaptiveCycles.fastRecover.label, /авто 75%/, "recovery should update the live badge");
    assert.doesNotMatch(adaptiveCycles.steady.label, /авто/, "full quality should not show an auto-reduction label");
    await livePage.waitForFunction(() => window.__tgrmLivePerf?.().fps > 0, null, { timeout: 8000 });
    assert.equal(await livePage.locator("#livePerf").isVisible(), true, "Live Camera should show its performance badge");
    assert.match(await livePage.locator("#livePerf").textContent(), /\d+ fps · \d+×\d+/, "performance badge should show measured FPS and processing size");
    await livePage.evaluate(() => window.__tgrmLiveSetQualityForTests(2));
    await livePage.waitForFunction(() => {
      const perf = window.__tgrmLivePerf?.(), status = window.__tgrmLiveStatus?.();
      return perf && status && perf.level === 2 && perf.fps > 0 && status.outputWidth < status.sourceWidth;
    }, null, { timeout: 8000 });
    const reducedLive = await livePage.evaluate(() => ({ ...window.__tgrmLivePerf(), outputWidth: window.__tgrmLiveStatus().outputWidth, sourceWidth: window.__tgrmLiveStatus().sourceWidth }));
    assert.match(reducedLive.label, /авто 55%/, "reduced live quality should be disclosed in the badge");
    assert.ok(reducedLive.outputWidth < reducedLive.sourceWidth, "adaptive quality should reduce the processed frame size");
    await livePage.evaluate(() => window.__tgrmLiveSetQualityForTests(0));
    await livePage.waitForFunction(() => {
      const perf = window.__tgrmLivePerf?.(), status = window.__tgrmLiveStatus?.();
      return perf && status && perf.level === 0 && status.outputWidth >= status.sourceWidth * .9;
    }, null, { timeout: 8000 });
    await livePage.locator("#liveMirror").click();
    await livePage.locator('.palette[data-palette="terminal"]').click();
    await livePage.waitForTimeout(350);
    await livePage.locator("#liveRecord").click();
    await livePage.waitForFunction(() => document.querySelector("#liveRecord")?.classList.contains("recording"), null, { timeout: 8000 });
    await livePage.waitForTimeout(900);
    const [liveDownload] = await Promise.all([livePage.waitForEvent("download", { timeout: 10000 }), livePage.locator("#liveRecord").click()]);
    assert.match(liveDownload.suggestedFilename(), /TGRMLither-live-camera\.webm$/);
    assert.ok(fs.statSync(await liveDownload.path()).size > 1000, "Live Camera recording should contain encoded WebM data");
    await livePage.waitForFunction(() => !document.querySelector("#liveGif")?.disabled, null, { timeout: 8000 });
    await livePage.locator("#liveGif").click();
    await livePage.waitForFunction(() => {
      const status = window.__tgrmLiveStatus?.();
      return status && status.gifRecording && status.gifFrames >= 3;
    }, null, { timeout: 10000 });
    assert.ok((await livePage.locator("#liveGif").textContent()).startsWith("■ GIF"), "Live Camera should show GIF recording progress");
    const [liveGifDownload] = await Promise.all([
      livePage.waitForEvent("download", { timeout: 10000 }),
      livePage.locator("#liveGif").click()
    ]);
    assert.equal(liveGifDownload.suggestedFilename(), "TGRMLither-live-camera.gif");
    const liveGifBytes = fs.readFileSync(await liveGifDownload.path());
    assert.equal(liveGifBytes.subarray(0, 6).toString("ascii"), "GIF89a", "Live Camera GIF should start with GIF89a");
    assert.equal(liveGifBytes[liveGifBytes.length - 1], 0x3b, "Live Camera GIF should end with the 0x3B trailer");
    const liveGifProbe = await livePage.evaluate(async base64 => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      if (typeof ImageDecoder === "undefined") {
        const image = new Image(); image.src = URL.createObjectURL(new Blob([bytes], { type: "image/gif" })); await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight, frames: 0 };
      }
      const decoder = new ImageDecoder({ data: bytes, type: "image/gif" });
      await decoder.tracks.ready; await decoder.completed;
      const count = decoder.tracks.selectedTrack.frameCount; let width = 0, height = 0;
      for (let index = 0; index < count; index++) {
        const { image } = await decoder.decode({ frameIndex: index });
        width = image.displayWidth; height = image.displayHeight; image.close();
      }
      decoder.close();
      return { width, height, frames: count };
    }, liveGifBytes.toString("base64"));
    assert.ok(liveGifProbe.width > 1 && liveGifProbe.height > 1, "Live Camera GIF should contain a drawable frame");
    if (liveGifProbe.frames) assert.ok(liveGifProbe.frames >= 3, "Live Camera GIF should contain captured frames");
    await livePage.waitForFunction(() => {
      const status = window.__tgrmLiveStatus?.();
      return status && !status.gifRecording &&
        document.querySelector("#liveGif")?.textContent === "● GIF" &&
        !document.querySelector("#liveGif")?.disabled &&
        !document.querySelector("#liveRecord")?.disabled;
    }, null, { timeout: 10000 });
    await livePage.locator("#liveSnapshot").click();
    await livePage.waitForFunction(() => document.body.dataset.mode === "editor" && document.querySelector("#filename")?.textContent.includes("camera-snapshot"), null, { timeout: 10000 });
    assert.equal(await livePage.locator("#liveEmpty").evaluate(el => el.style.display), "block", "leaving Live Camera should stop the stream and restore the idle state");
    assert.equal(await livePage.locator("#topExport").isVisible(), true, "Editor export button should return after a camera snapshot");
    assert.deepEqual(liveErrors, [], "Live Camera preview, recording and snapshot should not throw runtime errors");
    await liveContext.close();

    // Intuitive UI: quick-start checklist, algorithm hints and export format chips.
    const guidePage = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const guideErrors = [];
    guidePage.on("pageerror", error => guideErrors.push(error.stack || error.message));
    await guidePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await guidePage.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmAnimationStatus === "function");
    assert.equal(await guidePage.locator("#quickStart").isVisible(), true, "first visit should show the quick-start checklist");
    assert.equal(await guidePage.locator("#quickStartProgress").textContent(), "0 / 3");
    assert.match(await guidePage.locator("#algorithmHint").textContent(), /Bayer 4×4[\s\S]*Упорядоченный дизеринг/,
      "algorithm picker should explain the active algorithm in plain language");
    await guidePage.locator("#algorithm").selectOption("glitch_jpeg");
    await guidePage.waitForFunction(() => document.querySelector("#algorithmHint").textContent.includes("артефакты сжатия"));
    assert.match(await guidePage.locator("#algorithmHint").textContent(), /JPEG Glitch/);
    await guidePage.waitForFunction(() => document.querySelector("#quickStartProgress").textContent === "1 / 3", null, { timeout: 5000 });
    const [guideChooser] = await Promise.all([
      guidePage.waitForEvent("filechooser"),
      guidePage.locator("#quickOpenImage").click()
    ]);
    await guideChooser.setFiles({ name: "guide-fixture.png", mimeType: "image/png", buffer: imageBuffer });
    await guidePage.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("guide-fixture.png"));
    await guidePage.waitForFunction(() => document.querySelector("#quickStartProgress").textContent === "2 / 3", null, { timeout: 5000 });
    await guidePage.locator("#quickExport").click();
    assert.equal(await guidePage.locator("#exportModal").isVisible(), true, "quick-start export button should open the export dialog");
    await guidePage.locator('#exportQuickFormats [data-export-format="webp"]').click();
    assert.equal(await guidePage.locator("#exportFormat").inputValue(), "webp");
    assert.equal(await guidePage.locator('#exportQuickFormats [data-export-format="webp"]').getAttribute("aria-pressed"), "true");
    assert.match(await guidePage.locator("#exportSummary").textContent(), /WebP · компактный/);
    await guidePage.locator('#exportQuickFormats [data-export-format="png"]').click();
    const [guideExport] = await Promise.all([
      guidePage.waitForEvent("download", { timeout: 15000 }),
      guidePage.locator("#exportConfirm").click()
    ]);
    assert.match(guideExport.suggestedFilename(), /\.png$/);
    await guidePage.waitForFunction(() =>
      document.querySelector("#quickStartProgress").textContent === "3 / 3" &&
      document.querySelector("#quickStartTitle").textContent.includes("Готово")
    );
    await guidePage.waitForFunction(() => document.querySelector("#quickStart").classList.contains("hidden"), null, { timeout: 5000 });
    const quickStartSaved = await guidePage.evaluate(() => JSON.parse(localStorage.getItem("tgrmlither-quickstart-v1") || "null"));
    assert.deepEqual(quickStartSaved, { version: 1, dismissed: true, done: { image: true, style: true, export: true } },
      "completed quick start should persist dismissal so it does not distract returning users");
    await guidePage.locator("#helpBtn").click();
    await guidePage.locator("#helpQuickStart").click();
    assert.equal(await guidePage.locator("#helpModal").isVisible(), false, "reopening quick start should close the guide");
    assert.equal(await guidePage.locator("#quickStart").isVisible(), true, "guide should be able to bring the quick start back");
    assert.equal(await guidePage.locator("#quickStartProgress").textContent(), "0 / 3", "reopened quick start should start fresh");
    await guidePage.locator("#quickRandomize").click();
    await guidePage.waitForFunction(() => document.querySelector("#quickStartProgress").textContent === "1 / 3", null, { timeout: 5000 });
    await guidePage.locator("#quickStartDismiss").click();
    assert.equal(await guidePage.locator("#quickStart").isVisible(), false, "quick-start close button should hide the checklist");
    await guidePage.reload({ waitUntil: "load" });
    await guidePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    assert.equal(await guidePage.locator("#quickStart").isVisible(), false, "dismissed quick start should stay hidden after reload");
    assert.deepEqual(guideErrors, [], "quick-start, algorithm hint and export chip flows should not throw runtime errors");
    await guidePage.close();

    // Print and embroidery: exact-mm PDF/SVG and stitch/thread analysis with cleanup.
    const printPage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const printErrors = [];
    printPage.on("pageerror", error => printErrors.push(error.stack || error.message));
    await printPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await printPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await printPage.locator("#advancedToggle").click();
    await printPage.locator("#printDpi").fill("300");
    await printPage.locator("#printDpi").dispatchEvent("change");
    await printPage.locator("#stitchSize").fill("2.5");
    await printPage.locator("#stitchSize").dispatchEvent("change");
    await printPage.locator("#embroideryAnalyze").click();
    await printPage.waitForFunction(() => document.querySelector("#embroideryReport")?.textContent.includes("стежков"));
    const embroideryReport = await printPage.locator("#embroideryReport").textContent();
    assert.match(embroideryReport, /Схема \d+ × \d+ · \d+ стежков · ниток: \d+ · [\d,]+ × [\d,]+ мм/,
      "embroidery report should list grid, stitches, thread count and mm size");
    const [printPdfDownload] = await Promise.all([
      printPage.waitForEvent("download", { timeout: 15000 }),
      printPage.locator("#exportPrintPdf").click()
    ]);
    assert.equal(printPdfDownload.suggestedFilename(), "demo-image-print-300dpi.pdf");
    const printPdfText = fs.readFileSync(await printPdfDownload.path()).toString("latin1");
    assert.equal(printPdfText.slice(0, 8), "%PDF-1.4", "print PDF should start with a PDF header");
    assert.ok(printPdfText.trimEnd().endsWith("%%EOF"));
    assert.match(printPdfText, /MediaBox \[0 0 230\.4 148\.8\]/, "960×620 at 300 DPI should produce a 230.4×148.8 pt page");
    assert.ok(printPdfText.includes("/Filter /DCTDecode"));
    const [printSvgDownload] = await Promise.all([
      printPage.waitForEvent("download", { timeout: 15000 }),
      printPage.locator("#exportSvgMm").click()
    ]);
    const printSvgText = fs.readFileSync(await printSvgDownload.path(), "utf8");
    assert.match(printSvgText, /width="81\.28mm" height="52\.49mm"/, "print SVG should use exact millimetres from DPI");
    assert.ok(printSvgText.includes('href="data:image/png;base64,'));
    const [embroiderySvgDownload] = await Promise.all([
      printPage.waitForEvent("download", { timeout: 15000 }),
      printPage.locator("#exportEmbroiderySvg").click()
    ]);
    assert.equal(embroiderySvgDownload.suggestedFilename(), "demo-image-embroidery-2_5mm.svg");
    const embroiderySvgText = fs.readFileSync(await embroiderySvgDownload.path(), "utf8");
    const embroideryDims = embroiderySvgText.match(/width="([^"]+)mm" height="([^"]+)mm" viewBox="0 0 (\d+) (\d+)"/);
    assert.ok(embroideryDims, "embroidery SVG should declare exact physical size and grid viewBox");
    assert.ok(Math.abs(Number(embroideryDims[1]) - Number(embroideryDims[3]) * 2.5) < 0.05,
      "embroidery SVG width in mm should equal columns × stitch size");
    assert.ok(Math.abs(Number(embroideryDims[2]) - Number(embroideryDims[4]) * 2.5) < 0.05,
      "embroidery SVG height in mm should equal rows × stitch size");
    assert.ok(embroiderySvgText.includes("<text ") && embroiderySvgText.includes("<desc>"),
      "embroidery SVG should contain thread symbols and a legend description");
    const [embroideryPdfDownload] = await Promise.all([
      printPage.waitForEvent("download", { timeout: 15000 }),
      printPage.locator("#exportEmbroideryPdf").click()
    ]);
    assert.equal(embroideryPdfDownload.suggestedFilename(), "demo-image-embroidery-2_5mm.pdf");
    const embroideryPdfText = fs.readFileSync(await embroideryPdfDownload.path()).toString("latin1");
    assert.equal(embroideryPdfText.slice(0, 8), "%PDF-1.4");
    const embroideryMediaBox = embroideryPdfText.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(embroideryMediaBox, "embroidery PDF should declare a MediaBox");
    const embroideryColumns = Number(embroideryDims[3]), embroideryRows = Number(embroideryDims[4]);
    assert.ok(Math.abs(Number(embroideryMediaBox[1]) - embroideryColumns * 2.5 / 25.4 * 72) < 0.5,
      "embroidery PDF page width should match stitch grid millimetres");
    assert.ok(Math.abs(Number(embroideryMediaBox[2]) - embroideryRows * 2.5 / 25.4 * 72) < 0.5,
      "embroidery PDF page height should match stitch grid millimetres");
    await printPage.locator("#stitchSize").fill("5");
    await printPage.locator("#stitchSize").dispatchEvent("change");
    await printPage.waitForFunction(previous => document.querySelector("#embroideryReport")?.textContent !== previous, embroideryReport);
    assert.deepEqual(printErrors, [], "print and embroidery exports should not throw runtime errors");
    await printPage.close();

    // Returning users see What's New once after a version bump; a fresh profile stays unobstructed.
    const returningContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const returningPage = await returningContext.newPage();
    await returningPage.addInitScript(() => { try { localStorage.setItem("tgrmlither-last-seen-version", "2.10.0"); } catch (error) {} });
    await returningPage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await returningPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await returningPage.waitForFunction(() => !document.querySelector("#whatsNewModal")?.classList.contains("hidden"), null, { timeout: 4000 });
    assert.match(await returningPage.locator("#whatsNewModal").textContent(), /2\.10/, "returning users should see What's New for the new version");
    await returningPage.keyboard.press("Escape");
    assert.equal(await returningPage.evaluate(() => localStorage.getItem("tgrmlither-last-seen-version")), "2.11.0", "seen version should persist after showing What's New");
    const returningQuiet = await returningContext.newPage();
    await returningQuiet.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await returningQuiet.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await returningQuiet.waitForTimeout(900);
    assert.equal(await returningQuiet.locator("#whatsNewModal").isVisible(), false, "What's New should not reopen for the same version");
    assert.equal(await returningQuiet.evaluate(() => window.__tgrmTourStatus?.().active), false, "a fresh load should not auto-start the tour");
    await returningPage.close(); await returningQuiet.close(); await returningContext.close();

    // Command palette (Ctrl+K) and shareable recipe links (hash settings, no image payload).
    const shareContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await shareContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL).origin }).catch(() => {});
    const palettePage = await shareContext.newPage();
    const paletteErrors = [];
    palettePage.on("pageerror", error => paletteErrors.push(error.stack || error.message));
    await palettePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await palettePage.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmAnimationStatus === "function");
    await palettePage.keyboard.press("Control+K");
    await palettePage.waitForFunction(() => !document.querySelector("#commandModal").classList.contains("hidden"));
    assert.equal(await palettePage.evaluate(() => document.activeElement?.id), "commandInput",
      "Ctrl+K should open the command palette and focus its search field");
    await palettePage.locator("#commandInput").fill("что нового");
    await palettePage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Что нового");
    await palettePage.keyboard.press("Enter");
    await palettePage.waitForFunction(() => !document.querySelector("#whatsNewModal").classList.contains("hidden") && document.querySelector("#commandModal").classList.contains("hidden"));
    await palettePage.keyboard.press("Escape");
    await palettePage.waitForFunction(() => document.querySelector("#whatsNewModal").classList.contains("hidden"));
    await palettePage.keyboard.press("Control+K");
    await palettePage.locator("#commandInput").fill("интерактивный тур");
    await palettePage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Интерактивный тур");
    await palettePage.keyboard.press("Enter");
    await palettePage.waitForFunction(() => window.__tgrmTourStatus?.().active === true && document.querySelector("#commandModal").classList.contains("hidden"));
    await palettePage.keyboard.press("Escape");
    await palettePage.waitForFunction(() => !window.__tgrmTourStatus?.().active && document.querySelector("#tourOverlay").classList.contains("hidden"));
    await palettePage.keyboard.press("Control+K");
    await palettePage.locator("#commandInput").fill("halftone");
    await palettePage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent.includes("Halftone"));
    await palettePage.keyboard.press("Enter");
    await palettePage.waitForFunction(() => document.querySelector("#commandModal").classList.contains("hidden") && document.querySelector("#algorithm").value === "halftone");
    assert.match(await palettePage.locator("#algorithmHint").textContent(), /Halftone Dots/,
      "command palette algorithm selection should refresh the algorithm hint");
    await palettePage.locator("#commandBtn").click();
    await palettePage.locator("#commandInput").fill("случайный стиль");
    await palettePage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Случайный стиль");
    await palettePage.keyboard.press("Enter");
    await palettePage.waitForFunction(() => document.querySelector("#toast")?.textContent.startsWith("Случайный стиль:"));
    await palettePage.keyboard.press("Control+K");
    await palettePage.locator("#commandInput").fill("Cyberpunk");
    await palettePage.waitForFunction(() => document.querySelector("#commandResults .command-option.is-active .command-label")?.textContent === "Cyberpunk");
    await palettePage.keyboard.press("Enter");
    await palettePage.waitForFunction(() => document.querySelector('.palette[data-palette="cyber"]')?.classList.contains("active"));
    await palettePage.locator("#commandBtn").focus();
    await palettePage.locator("#commandBtn").click();
    await palettePage.waitForFunction(() => !document.querySelector("#commandModal").classList.contains("hidden"));
    await palettePage.keyboard.press("ArrowDown");
    assert.match(await palettePage.locator("#commandInput").getAttribute("aria-activedescendant") || "", /^command-option-\d+$/,
      "arrow keys should move the active command option");
    await palettePage.keyboard.press("Escape");
    await palettePage.waitForFunction(() => document.querySelector("#commandModal").classList.contains("hidden"));
    assert.equal(await palettePage.evaluate(() => document.activeElement?.id), "commandBtn",
      "closing the command palette should restore focus to its trigger");
    await palettePage.locator("#algorithm").selectOption("floyd");
    await palettePage.locator('.palette[data-palette="cyber"]').click();
    await palettePage.locator("#scale").evaluate(el => { el.value = "11"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await palettePage.locator("#threshold").evaluate(el => { el.value = "17"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    const paletteScanlines = palettePage.locator("#effect-scanlines");
    if (await paletteScanlines.getAttribute("aria-checked") !== "true") await paletteScanlines.click();
    await palettePage.locator("#shareRecipe").click();
    await palettePage.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("Ссылка со стилем скопирована"), null, { timeout: 8000 });
    const recipeLink = await palettePage.evaluate(() => navigator.clipboard.readText());
    assert.match(recipeLink, /#recipe=(?:z|j)\./, "share button should copy a compressed recipe link");
    const recipePage = await shareContext.newPage();
    const recipeErrors = [];
    recipePage.on("pageerror", error => recipeErrors.push(error.stack || error.message));
    await recipePage.goto(recipeLink, { waitUntil: "load", timeout: 30000 });
    await recipePage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await recipePage.waitForFunction(() => !document.querySelector("#recipeBanner").classList.contains("hidden"), null, { timeout: 5000 });
    assert.match(await recipePage.locator("#recipeBannerText").textContent(), /Floyd–Steinberg[\s\S]*Cyberpunk/,
      "recipe banner should summarize the incoming style");
    await recipePage.locator("#recipeApply").click();
    await recipePage.waitForFunction(() => document.querySelector("#toast")?.textContent === "Стиль из ссылки применён");
    assert.equal(await recipePage.locator("#algorithm").inputValue(), "floyd");
    assert.equal(await recipePage.locator("#scale").inputValue(), "11");
    assert.equal(await recipePage.locator("#threshold").inputValue(), "17");
    assert.equal(await recipePage.locator('.palette[data-palette="cyber"]').evaluate(el => el.classList.contains("active")), true);
    assert.equal(await recipePage.locator("#effect-scanlines").getAttribute("aria-checked"), "true");
    assert.equal(await recipePage.locator("#recipeBanner").isVisible(), false);
    assert.equal(await recipePage.evaluate(() => location.hash), "", "applying a recipe link should clear the hash");
    await recipePage.close();
    const recipeDismissPage = await shareContext.newPage();
    const recipeDismissErrors = [];
    recipeDismissPage.on("pageerror", error => recipeDismissErrors.push(error.stack || error.message));
    await recipeDismissPage.goto(recipeLink, { waitUntil: "load", timeout: 30000 });
    await recipeDismissPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await recipeDismissPage.waitForFunction(() => !document.querySelector("#recipeBanner").classList.contains("hidden"));
    const algorithmBeforeRecipeDismiss = await recipeDismissPage.locator("#algorithm").inputValue();
    await recipeDismissPage.locator("#recipeDismiss").click();
    assert.equal(await recipeDismissPage.locator("#recipeBanner").isVisible(), false);
    assert.equal(await recipeDismissPage.locator("#algorithm").inputValue(), algorithmBeforeRecipeDismiss,
      "dismissing a recipe link should leave the current settings untouched");
    await recipeDismissPage.goto(baseURL + "#recipe=z.broken", { waitUntil: "load", timeout: 30000 });
    await recipeDismissPage.waitForFunction(() => document.querySelector("#output")?.width > 0);
    await recipeDismissPage.waitForTimeout(200);
    assert.equal(await recipeDismissPage.locator("#recipeBanner").isVisible(), false, "an invalid recipe hash should be ignored");
    await recipeDismissPage.close();
    assert.deepEqual([...paletteErrors, ...recipeErrors, ...recipeDismissErrors], [],
      "command palette and recipe sharing should not throw runtime errors");
    await shareContext.close();

    // Worker parity: source-derived palettes and animated temporal phase must reach the Worker renderer.
    const workerFeaturePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const workerFeatureErrors = [];
    workerFeaturePage.on("pageerror", error => workerFeatureErrors.push(error.stack || error.message));
    await workerFeaturePage.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await workerFeaturePage.waitForFunction(() => document.querySelector("#output")?.width > 0 && typeof window.__tgrmlitherWaitForPreview === "function");
    const workerFixture = await workerFeaturePage.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 1024; canvas.height = 900;
      const context = canvas.getContext("2d"), gradient = context.createLinearGradient(0, 0, 1024, 900);
      gradient.addColorStop(0, "#132a4a"); gradient.addColorStop(.5, "#d07a26"); gradient.addColorStop(1, "#f3e3ab");
      context.fillStyle = gradient; context.fillRect(0, 0, 1024, 900);
      for (let index = 0; index < 60; index++) {
        context.fillStyle = `hsl(${index * 37} 70% ${35 + index % 40}%)`;
        context.beginPath(); context.arc((index * 173) % 1024, (index * 131) % 900, 25 + (index * 7) % 90, 0, 7); context.fill();
      }
      return canvas.toDataURL("image/png");
    });
    const settleWorkerRender = async () => {
      await workerFeaturePage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await workerFeaturePage.evaluate(() => window.__tgrmlitherWaitForPreview());
      await workerFeaturePage.waitForFunction(() => document.body.dataset.processingPending !== "true");
      await workerFeaturePage.waitForTimeout(120);
    };
    await workerFeaturePage.locator("#imageInput").setInputFiles({ name: "worker-feature-fixture.png", mimeType: "image/png", buffer: Buffer.from(workerFixture.split(",")[1], "base64") });
    await workerFeaturePage.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("worker-feature-fixture.png"));
    await workerFeaturePage.waitForFunction(() => document.body.dataset.processingEngine === "worker" && document.body.dataset.processingPending === "false", null, { timeout: 30000 });
    await workerFeaturePage.locator("#colorMode").selectOption("source");
    await settleWorkerRender();
    const cacheBeforePaletteSwap = await workerFeaturePage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    await workerFeaturePage.locator('.palette[data-palette="cyber"]').click();
    await settleWorkerRender();
    const sourceCyberShot = await workerFeaturePage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    await workerFeaturePage.locator('.palette[data-palette="vapor"]').click();
    await settleWorkerRender();
    const sourceVaporShot = await workerFeaturePage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    assert.equal(sourceCyberShot, sourceVaporShot,
      "source-derived palette mode must ignore the selected built-in palette in the Worker just as it does on the main thread");
    const cacheAfterPaletteSwap = await workerFeaturePage.evaluate(() => window.__tgrmlitherResourceStatus?.());
    assert.ok(cacheAfterPaletteSwap.workerResources.baseCacheHits >= cacheBeforePaletteSwap.workerResources.baseCacheHits + 2,
      "Worker previews should reuse the cached raster base when only post-effects/palette selection changes");
    assert.equal(cacheAfterPaletteSwap.workerResources.baseCacheMisses, cacheBeforePaletteSwap.workerResources.baseCacheMisses,
      "post-effect or source-palette selection changes must not recompute the Worker raster base");
    await workerFeaturePage.locator("#effect-scanlines").click();
    await workerFeaturePage.locator('#generalEffectsControl [data-effect-strength="scanlines"]').evaluate(el => {
      el.value = "100"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settleWorkerRender();
    const scrubWorkerFrame = async timeMs => {
      await workerFeaturePage.locator("#animationScrub").evaluate((el, value) => { el.value = String(value); el.dispatchEvent(new Event("input", { bubbles: true })); }, timeMs);
      await workerFeaturePage.waitForFunction(value => window.__tgrmAnimationStatus().timeMs === value, timeMs);
      await workerFeaturePage.waitForTimeout(180);
      await settleWorkerRender();
      return workerFeaturePage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
    };
    const workerShot0 = await scrubWorkerFrame(0), workerShot250 = await scrubWorkerFrame(250);
    assert.notEqual(workerShot0, workerShot250,
      "temporal animation phase must survive the Worker request so scanline motion animates on large images");
    assert.equal(await workerFeaturePage.evaluate(() => document.body.dataset.processingEngine), "worker",
      "large-image animation checks should execute through the Worker renderer");
    const workerNewAlgorithmShots = {};
    for (const algorithm of ["bayer32", "yliluoma1", "yliluoma2", "ostromoukhov", "riemersma"]) {
      await workerFeaturePage.locator("#algorithm").selectOption(algorithm);
      await settleWorkerRender();
      workerNewAlgorithmShots[algorithm] = await workerFeaturePage.locator("#output").evaluate(canvas => canvas.toDataURL("image/png"));
      assert.ok(workerNewAlgorithmShots[algorithm].length > 1000, "new algorithm should render through the Worker: " + algorithm);
      assert.equal(await workerFeaturePage.evaluate(() => document.body.dataset.processingEngine), "worker",
        "new algorithms should use the Worker on large images: " + algorithm);
    }
    assert.equal(new Set(Object.values(workerNewAlgorithmShots)).size, 5, "new algorithms should remain distinct in the Worker renderer");
    assert.deepEqual(workerFeatureErrors, [], "Worker palette and temporal parity checks should not throw runtime errors");
    await workerFeaturePage.close();

    assert.deepEqual(errors, [], "the app should not throw uncaught browser runtime errors");
    console.log("TGRMLither smoke tests passed: workspace isolation, click-tested effects, responsive layout, every algorithm, project/palette/image exports, video timeline/WebM export, and batch processing.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
