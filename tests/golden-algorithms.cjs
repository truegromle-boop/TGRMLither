const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const goldenPath = path.join(__dirname, "golden", "algorithms.json");
const fixturePath = path.join(__dirname, "golden", "fixture-192x144.png");
const updateGolden = process.env.UPDATE_GOLDEN === "1";
const fixture = {
  source: "fixture-192x144.png",
  width: 192,
  height: 144,
  // The PNG is 48×36 design upscaled 4× with uniform 4×4 blocks, so a 4× downscale lands on exact
  // source pixels in every browser (no resampling drift) while pattern marks stay 4 px large.
  settings: { scale: 4, palette: "moss", levels: 4, qualityMode: "balanced" }
};
// Canvas-rendered modes are not bit-identical between browser builds (Chrome 160 on Windows vs
// CI Chromium 140 on Linux), so they use tolerant 8×6 block colour means instead of exact hashes.
// Filters/transforms (glitches, mosaic, lines) only differ in isolated pixels; thin vector strokes
// and tiny arcs (patterns, CMYK) rasterize noticeably differently, so they get a relaxed tolerance
// plus a same-browser determinism check.
const tolerantModes = new Set([
  "lines", "glitch_jpeg", "glitch_scanlines", "glitch_pixels", "glitch_blocks", "glitch_interlace", "glitch_sort", "glitch_color",
  "special_mosaic"
]);
const relaxedModes = new Set([
  "beehive", "halftone", "crosshatch", "diagonal", "waves", "concentric", "modulation", "spiral", "special_cmyk"
]);
const TOLERANT_BLOCKS = { columns: 8, rows: 6, block: 24, maxMeanDelta: 1.5, maxBlockDelta: 12 };
const RELAXED_THRESHOLDS = { maxMeanDelta: 35, maxBlockDelta: 50 };

(async () => {
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.stack || error.message));
    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    // The source PNG is committed rather than drawn in-browser: Canvas anti-aliasing differs across browser builds.
    await page.locator("#imageInput").setInputFiles({
      name: "golden-fixture-192x144.png", mimeType: "image/png",
      buffer: fs.readFileSync(fixturePath)
    });
    await page.waitForFunction(() => document.querySelector("#filename")?.textContent.includes("golden-fixture-192x144.png"), null, { timeout: 15000 });

    const settle = async () => {
      await page.evaluate(() => window.__tgrmlitherWaitForPreview?.());
      await page.waitForTimeout(110);
      await page.evaluate(() => window.__tgrmlitherWaitForPreview?.());
    };
    await settle();
    await page.locator("#advancedToggle").click();
    await page.locator("#scale").evaluate((element, value) => {
      element.value = String(value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, fixture.settings.scale);
    await settle();

    const hashCanvas = async () => {
      const result = await page.locator("#output").evaluate((canvas, blocks) => {
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let hash = 2166136261;
        for (let index = 0; index < data.length; index++) {
          hash ^= data[index];
          hash = Math.imul(hash, 16777619);
        }
        const means = [];
        const area = blocks.block * blocks.block;
        for (let by = 0; by < blocks.rows; by++) {
          for (let bxc = 0; bxc < blocks.columns; bxc++) {
            let red = 0, green = 0, blue = 0;
            for (let y = by * blocks.block; y < (by + 1) * blocks.block; y++) {
              for (let x = bxc * blocks.block; x < (bxc + 1) * blocks.block; x++) {
                const offset = (y * canvas.width + x) * 4;
                red += data[offset]; green += data[offset + 1]; blue += data[offset + 2];
              }
            }
            means.push(Math.round(red / area * 10) / 10, Math.round(green / area * 10) / 10, Math.round(blue / area * 10) / 10);
          }
        }
        return { hash: (hash >>> 0).toString(16).padStart(8, "0"), width: canvas.width, height: canvas.height, means };
      }, TOLERANT_BLOCKS);
      assert.equal(result.width, fixture.width, "golden fixture width should stay stable");
      assert.equal(result.height, fixture.height, "golden fixture height should stay stable");
      return result;
    };

    const algorithms = await page.locator("#algorithm option").evaluateAll(options =>
      options.map(option => option.value).filter(value => !["shape", "ascii"].includes(value))
    );
    assert.equal(algorithms.length, 71, "golden sweep should cover all 71 still-image algorithms");
    const results = {};
    const started = Date.now();
    for (const algorithm of algorithms) {
      await page.locator("#algorithm").selectOption(algorithm);
      await settle();
      results[algorithm] = await hashCanvas();
    }
    const variants = {};
    await page.locator("#algorithm").selectOption("floyd");
    await settle();
    await page.locator("#colorMatch").selectOption("oklab");
    await settle();
    variants.floyd_oklab = await hashCanvas();
    await page.locator("#linearDiffusion").click();
    await settle();
    variants.floyd_oklab_linear = await hashCanvas();
    await page.locator("#colorMatch").selectOption("rgb");
    await page.locator("#linearDiffusion").click();
    await settle();
    for (const algorithm of ["blueNoise", "blueNoise64"]) {
      await page.locator("#algorithm").selectOption(algorithm);
      await settle();
      variants[algorithm] = await hashCanvas();
    }
    assert.notEqual(variants.blueNoise64.hash, variants.blueNoise.hash, "Blue Noise 64×64 should differ from Blue Noise 16×16 on the golden fixture");
    for (const algorithm of algorithms.filter(name => relaxedModes.has(name))) {
      await page.locator("#algorithm").selectOption(algorithm);
      await settle();
      assert.equal((await hashCanvas()).hash, results[algorithm].hash, "browser-rasterized algorithm should stay deterministic within the same browser: " + algorithm);
    }
    assert.equal(errors.length, 0, "golden sweep should not create page errors: " + errors.join("; "));
    const strictAlgorithms = {}, tolerantAlgorithms = {}, relaxedAlgorithms = {};
    for (const algorithm of algorithms) {
      const result = results[algorithm];
      if (relaxedModes.has(algorithm)) {
        relaxedAlgorithms[algorithm] = { referenceHash: result.hash, width: result.width, height: result.height, means: result.means };
      } else if (tolerantModes.has(algorithm)) {
        tolerantAlgorithms[algorithm] = { referenceHash: result.hash, width: result.width, height: result.height, means: result.means };
      } else {
        strictAlgorithms[algorithm] = { hash: result.hash, width: result.width, height: result.height };
      }
    }
    let previousGolden = null;
    try { if (fs.existsSync(goldenPath)) previousGolden = JSON.parse(fs.readFileSync(goldenPath, "utf8")); } catch (error) { previousGolden = null; }
    const approvedRelaxedHashes = {};
    for (const algorithm of Object.keys(relaxedAlgorithms)) {
      approvedRelaxedHashes[algorithm] = [...new Set([...(previousGolden?.approvedRelaxedHashes?.[algorithm] || []), relaxedAlgorithms[algorithm].referenceHash])];
    }
    const current = {
      fixture,
      tolerantBlocks: TOLERANT_BLOCKS,
      relaxedThresholds: RELAXED_THRESHOLDS,
      approvedRelaxedHashes,
      algorithms: strictAlgorithms,
      tolerantAlgorithms,
      relaxedAlgorithms,
      variants
    };
    if (updateGolden) {
      fs.mkdirSync(path.dirname(goldenPath), { recursive: true });
      fs.writeFileSync(goldenPath, JSON.stringify(current) + "\n");
      console.log(`Golden algorithm hashes updated: ${Object.keys(strictAlgorithms).length} exact + ${Object.keys(tolerantAlgorithms).length} tolerant + ${Object.keys(relaxedAlgorithms).length} browser-rasterized + ${Object.keys(variants).length} variants in ${Date.now() - started} ms.`);
    } else {
      assert.ok(fs.existsSync(goldenPath), "tests/golden/algorithms.json is missing; run with UPDATE_GOLDEN=1");
      const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8"));
      assert.deepEqual(golden.fixture, fixture, "golden fixture settings changed; regenerate intentionally with UPDATE_GOLDEN=1");
      assert.deepEqual(golden.tolerantBlocks, TOLERANT_BLOCKS, "tolerant block settings changed; regenerate intentionally with UPDATE_GOLDEN=1");
      assert.deepEqual(golden.relaxedThresholds, RELAXED_THRESHOLDS, "relaxed thresholds changed; regenerate intentionally with UPDATE_GOLDEN=1");
      const expectedAlgorithms = [
        ...Object.keys(golden.algorithms),
        ...Object.keys(golden.tolerantAlgorithms || {}),
        ...Object.keys(golden.relaxedAlgorithms || {})
      ].sort();
      assert.deepEqual(expectedAlgorithms, [...algorithms].sort(), "algorithm list changed; regenerate golden hashes intentionally");
      const mismatches = [];
      for (const algorithm of Object.keys(strictAlgorithms)) {
        const actual = strictAlgorithms[algorithm], expected = golden.algorithms[algorithm];
        if (!expected || actual.hash !== expected.hash || actual.width !== expected.width || actual.height !== expected.height) {
          mismatches.push(`${algorithm}: expected ${expected?.hash} (${expected?.width}×${expected?.height}), got ${actual.hash} (${actual.width}×${actual.height})`);
        }
      }
      const strictBuilds = process.env.GOLDEN_STRICT_BUILDS === "1";
      const compareBlocks = (label, actualMap, goldenMap, thresholds) => {
        for (const algorithm of Object.keys(actualMap)) {
          const actual = actualMap[algorithm], expected = goldenMap?.[algorithm];
          if (!expected || !Array.isArray(expected.means) || expected.means.length !== actual.means.length) {
            mismatches.push(`${algorithm}: ${label} golden block means are missing or malformed`);
            continue;
          }
          if (label === "relaxed") {
            const approved = golden.approvedRelaxedHashes?.[algorithm] || [];
            if (approved.includes(actual.referenceHash)) continue;
            if (strictBuilds) {
              mismatches.push(`${algorithm}: exact pixel hash ${actual.referenceHash} is not an approved browser-build hash (${approved.join(", ") || "none"})`);
              continue;
            }
          }
          let sum = 0, max = 0;
          for (let index = 0; index < actual.means.length; index++) {
            const delta = Math.abs(actual.means[index] - expected.means[index]);
            sum += delta; if (delta > max) max = delta;
          }
          const meanDelta = sum / actual.means.length;
          if (meanDelta > thresholds.maxMeanDelta || max > thresholds.maxBlockDelta) {
            mismatches.push(`${algorithm}: ${label} block means drifted (mean ${meanDelta.toFixed(3)} > ${thresholds.maxMeanDelta} or max ${max.toFixed(1)} > ${thresholds.maxBlockDelta}; local hash ${actual.referenceHash}, reference ${expected.referenceHash})`);
          }
        }
      };
      compareBlocks("tolerant", tolerantAlgorithms, golden.tolerantAlgorithms, TOLERANT_BLOCKS);
      compareBlocks("relaxed", relaxedAlgorithms, golden.relaxedAlgorithms, RELAXED_THRESHOLDS);
      for (const [name, actual] of Object.entries(variants)) {
        const expected = golden.variants?.[name];
        if (!expected || actual.hash !== expected.hash || actual.width !== expected.width || actual.height !== expected.height) {
          mismatches.push(`variant ${name}: expected ${expected?.hash}, got ${actual.hash}`);
        }
      }
      assert.deepEqual(mismatches, [], "golden algorithm hashes changed (regenerate only for intentional visual changes):\n" + mismatches.join("\n"));
      console.log(`Golden algorithm hashes matched: ${Object.keys(strictAlgorithms).length} exact + ${Object.keys(tolerantAlgorithms).length} tolerant + ${Object.keys(relaxedAlgorithms).length} browser-rasterized algorithms + ${Object.keys(variants).length} colour/diffusion variants.`);
    }
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
