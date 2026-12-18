const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const budgets = {
  bootMs: 8000,
  demoBayer4Ms: 900,
  demoFloydMs: 1100,
  demoHalftoneMs: 2200,
  demoSpecialMs: 1500,
  demoEffectMs: 1100,
  fourKBayer4Ms: 5000,
  fourKFloydMs: 6000,
  fourKGlitchMs: 6000,
  fourKHalftoneMs: 12000,
  fourKEffectMs: 3500,
  liveHeavyFps: 5
};

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const round1 = value => Math.round(value * 10) / 10;

(async () => {
  const launchOptions = {
    headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"]
  };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await context.grantPermissions(["camera", "microphone"], { origin: new URL(baseURL).origin }).catch(() => {});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.stack || error.message));

    const settle = async () => {
      await page.evaluate(async () => {
        for (let index = 0; index < 300; index++) {
          if (document.body.dataset.processingPending === "true") await window.__tgrmlitherWaitForPreview?.();
          await new Promise(resolve => requestAnimationFrame(resolve));
          if (index >= 1 && document.body.dataset.processingPending !== "true") break;
        }
      });
    };
    const timed = async action => {
      const started = Date.now();
      await action();
      await settle();
      return Date.now() - started;
    };
    const selectAlgorithm = async algorithm => timed(() => page.locator("#algorithm").selectOption(algorithm));
    const setRange = async (selector, value) => timed(() => page.locator(selector).evaluate((element, next) => {
      element.value = String(next);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, value));

    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    await settle();
    const bootMs = await page.evaluate(() => Math.round(performance.now()));

    // Demo 960×620: algorithm switches warm up caches naturally between distinct modes.
    const demoAlgorithms = {};
    for (const algorithm of ["bayer4", "floyd", "halftone", "special_cmyk"]) {
      demoAlgorithms[algorithm] = [];
      for (let round = 0; round < 3; round++) demoAlgorithms[algorithm].push(await selectAlgorithm(algorithm));
    }
    const demoBayer4Ms = median(demoAlgorithms.bayer4);
    const demoFloydMs = median(demoAlgorithms.floyd);
    const demoHalftoneMs = median(demoAlgorithms.halftone);
    const demoSpecialMs = median(demoAlgorithms.special_cmyk);
    await selectAlgorithm("bayer4");
    await page.locator("#advancedToggle").click();
    const glowToggle = page.locator("#effect-glow");
    if (await glowToggle.getAttribute("aria-checked") !== "true") { await glowToggle.click(); await settle(); }
    const demoEffectRuns = [];
    for (const value of [62, 78, 55]) demoEffectRuns.push(await setRange('#generalEffectsControl [data-effect-strength="glow"]', value));
    const demoEffectMs = median(demoEffectRuns);
    if (await glowToggle.getAttribute("aria-checked") === "true") { await glowToggle.click(); await settle(); }

    // 4K fixture rendered in-browser, then processed through the OffscreenCanvas Worker.
    const dataURL = await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 3840; canvas.height = 2160;
      const ctx = canvas.getContext("2d");
      const gradient = ctx.createLinearGradient(0, 0, 3840, 2160);
      gradient.addColorStop(0, "#132a4a"); gradient.addColorStop(.45, "#d07a26"); gradient.addColorStop(.75, "#7a9a47"); gradient.addColorStop(1, "#f3e3ab");
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 3840, 2160);
      for (let index = 0; index < 180; index++) {
        ctx.fillStyle = `hsla(${(index * 47) % 360} 68% ${36 + (index * 13) % 42}% / .5)`;
        ctx.beginPath(); ctx.arc((index * 541) % 3840, (index * 337) % 2160, 30 + (index * 19) % 220, 0, Math.PI * 2); ctx.fill();
      }
      return canvas.toDataURL("image/png");
    });
    const dataBuffer = Buffer.from(dataURL.split(",")[1], "base64");
    await page.locator("#imageInput").setInputFiles({ name: "perf-4k.png", mimeType: "image/png", buffer: dataBuffer });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("perf-4k.png"), null, { timeout: 20000 });
    await settle();
    const engine4k = await page.evaluate(() => ({
      engine: document.body.dataset.processingEngine,
      size: [document.querySelector("#output").width, document.querySelector("#output").height]
    }));
    assert.deepEqual(engine4k.size, [3840, 2160], "4K performance fixture should render at full resolution");

    const timings4k = {};
    for (const algorithm of ["bayer4", "floyd", "glitch_jpeg", "halftone"]) {
      timings4k[algorithm] = [];
      for (let round = 0; round < 2; round++) timings4k[algorithm].push(await selectAlgorithm(algorithm));
    }
    const fourKBayer4Ms = average(timings4k.bayer4);
    const fourKFloydMs = average(timings4k.floyd);
    const fourKGlitchMs = average(timings4k.glitch_jpeg);
    const fourKHalftoneMs = average(timings4k.halftone);
    await selectAlgorithm("bayer4");
    if (await glowToggle.getAttribute("aria-checked") !== "true") { await glowToggle.click(); await settle(); }
    const fourKEffectRuns = [];
    for (const value of [65, 80]) fourKEffectRuns.push(await setRange('#generalEffectsControl [data-effect-strength="glow"]', value));
    const fourKEffectMs = median(fourKEffectRuns);
    if (await glowToggle.getAttribute("aria-checked") === "true") { await glowToggle.click(); await settle(); }

    // Heavy Live Camera workload on the fake 720p stream: report FPS/badge, including any automatic quality step.
    await page.locator('.topnav [data-mode="live"]').click();
    await page.waitForFunction(() => document.body.dataset.mode === "live");
    await page.locator("#liveStart").click();
    await page.waitForFunction(() => {
      const status = window.__tgrmLiveStatus?.();
      return status && status.active && status.ready && status.sourceWidth >= 16;
    }, null, { timeout: 25000 });
    await page.waitForTimeout(1600);
    const liveBaseline = await page.evaluate(() => document.querySelector("#livePerf")?.textContent || "");
    await page.locator("#algorithm").selectOption("halftone");
    // Allow up to three 75→55→40% steps (2.2 s or 1.3 s cooldown each) plus a fresh FPS window.
    await page.waitForTimeout(7200);
    const liveHeavy = await page.evaluate(() => ({
      badge: document.querySelector("#livePerf")?.textContent || "",
      output: [document.querySelector("#liveOutput").width, document.querySelector("#liveOutput").height],
      status: window.__tgrmLiveStatus?.(),
      perf: window.__tgrmLivePerf?.()
    }));
    const heavyFps = liveHeavy.perf?.fps || 0;

    const report = {
      bootMs,
      demo: { bayer4Ms: demoBayer4Ms, floydMs: demoFloydMs, halftoneMs: demoHalftoneMs, specialCmykMs: demoSpecialMs, glowStrengthMs: demoEffectMs, runs: demoAlgorithms },
      fourK: { engine: engine4k.engine, bayer4Ms: Math.round(fourKBayer4Ms), floydMs: Math.round(fourKFloydMs), glitchJpegMs: Math.round(fourKGlitchMs), halftoneMs: Math.round(fourKHalftoneMs), glowStrengthMs: fourKEffectMs, runs: timings4k },
      live: { baselineBadge: liveBaseline, heavyBadge: liveHeavy.badge, heavyFps: round1(heavyFps), heavyLevel: liveHeavy.perf?.level ?? null, output: liveHeavy.output },
      budgets
    };
    console.log("Performance report:\n" + JSON.stringify(report, null, 2));

    assert.ok(bootMs <= budgets.bootMs, `boot ${bootMs} ms exceeds budget ${budgets.bootMs} ms`);
    assert.ok(demoBayer4Ms <= budgets.demoBayer4Ms, `demo Bayer4 ${demoBayer4Ms} ms exceeds budget ${budgets.demoBayer4Ms} ms`);
    assert.ok(demoFloydMs <= budgets.demoFloydMs, `demo Floyd ${demoFloydMs} ms exceeds budget ${budgets.demoFloydMs} ms`);
    assert.ok(demoHalftoneMs <= budgets.demoHalftoneMs, `demo Halftone ${demoHalftoneMs} ms exceeds budget ${budgets.demoHalftoneMs} ms`);
    assert.ok(demoSpecialMs <= budgets.demoSpecialMs, `demo CMYK ${demoSpecialMs} ms exceeds budget ${budgets.demoSpecialMs} ms`);
    assert.ok(demoEffectMs <= budgets.demoEffectMs, `demo glow change ${demoEffectMs} ms exceeds budget ${budgets.demoEffectMs} ms`);
    assert.ok(fourKBayer4Ms <= budgets.fourKBayer4Ms, `4K Bayer4 ${Math.round(fourKBayer4Ms)} ms exceeds budget ${budgets.fourKBayer4Ms} ms`);
    assert.ok(fourKFloydMs <= budgets.fourKFloydMs, `4K Floyd ${Math.round(fourKFloydMs)} ms exceeds budget ${budgets.fourKFloydMs} ms`);
    assert.ok(fourKGlitchMs <= budgets.fourKGlitchMs, `4K glitch ${Math.round(fourKGlitchMs)} ms exceeds budget ${budgets.fourKGlitchMs} ms`);
    assert.ok(fourKHalftoneMs <= budgets.fourKHalftoneMs, `4K Halftone ${Math.round(fourKHalftoneMs)} ms exceeds budget ${budgets.fourKHalftoneMs} ms`);
    assert.ok(fourKEffectMs <= budgets.fourKEffectMs, `4K glow change ${fourKEffectMs} ms exceeds budget ${budgets.fourKEffectMs} ms`);
    assert.match(liveHeavy.badge, /\d+ fps · \d+×\d+/, "heavy Live Camera run should keep reporting measured FPS and frame size after adapting");
    assert.ok(heavyFps >= budgets.liveHeavyFps, `heavy Live Camera ${heavyFps} fps is below sanity floor ${budgets.liveHeavyFps} fps`);
    assert.deepEqual(errors, [], "performance run should not create page errors");
    console.log(`Performance budgets passed (demo ${demoBayer4Ms}/${demoFloydMs}/${demoHalftoneMs} ms; 4K ${Math.round(fourKBayer4Ms)}/${Math.round(fourKFloydMs)}/${Math.round(fourKHalftoneMs)} ms; Live heavy ${round1(heavyFps)} fps, ${liveHeavy.badge}).`);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
