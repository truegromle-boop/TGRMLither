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
  // scale 1 keeps the 192×144 grid 1:1 with the source pixels (no browser-dependent downscale resampling).
  settings: { scale: 1, palette: "moss", levels: 4, qualityMode: "balanced" }
};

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
      const result = await page.locator("#output").evaluate(canvas => {
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let hash = 2166136261;
        for (let index = 0; index < data.length; index++) {
          hash ^= data[index];
          hash = Math.imul(hash, 16777619);
        }
        return { hash: (hash >>> 0).toString(16).padStart(8, "0"), width: canvas.width, height: canvas.height };
      });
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
    assert.equal(errors.length, 0, "golden sweep should not create page errors: " + errors.join("; "));
    const current = { fixture, algorithms: results, variants };
    if (updateGolden) {
      fs.mkdirSync(path.dirname(goldenPath), { recursive: true });
      fs.writeFileSync(goldenPath, JSON.stringify(current, null, 2) + "\n");
      console.log(`Golden algorithm hashes updated: ${algorithms.length} algorithms + ${Object.keys(variants).length} variants in ${Date.now() - started} ms.`);
    } else {
      assert.ok(fs.existsSync(goldenPath), "tests/golden/algorithms.json is missing; run with UPDATE_GOLDEN=1");
      const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8"));
      assert.deepEqual(golden.fixture, fixture, "golden fixture settings changed; regenerate intentionally with UPDATE_GOLDEN=1");
      assert.deepEqual(Object.keys(golden.algorithms), algorithms, "algorithm list changed; regenerate golden hashes intentionally");
      const mismatches = [];
      for (const algorithm of algorithms) {
        const actual = results[algorithm], expected = golden.algorithms[algorithm];
        if (!expected || actual.hash !== expected.hash || actual.width !== expected.width || actual.height !== expected.height) {
          mismatches.push(`${algorithm}: expected ${expected?.hash} (${expected?.width}×${expected?.height}), got ${actual.hash} (${actual.width}×${actual.height})`);
        }
      }
      for (const [name, actual] of Object.entries(variants)) {
        const expected = golden.variants?.[name];
        if (!expected || actual.hash !== expected.hash || actual.width !== expected.width || actual.height !== expected.height) {
          mismatches.push(`variant ${name}: expected ${expected?.hash}, got ${actual.hash}`);
        }
      }
      assert.deepEqual(mismatches, [], "golden algorithm hashes changed (regenerate only for intentional visual changes):\n" + mismatches.join("\n"));
      console.log(`Golden algorithm hashes matched: ${algorithms.length} algorithms + ${Object.keys(variants).length} colour/diffusion variants.`);
    }
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
