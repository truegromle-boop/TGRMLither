const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/tgrmlither-qa/node_modules/playwright");

const baseURL = process.env.TGRM_BASE_URL || "http://127.0.0.1:4173/";
const axePath = process.env.AXE_MODULE || "/tmp/tgrmlither-qa/node_modules/axe-core/axe.min.js";
const axeSource = fs.readFileSync(axePath, "utf8");

(async () => {
  const launchOptions = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.stack || error.message));
    await page.goto(baseURL, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("#output")?.width > 0, null, { timeout: 20000 });
    await page.waitForTimeout(250);
    await page.addScriptTag({ content: axeSource });

    async function audit(label) {
      const violations = await page.evaluate(async () => {
        const results = await window.axe.run(document, { resultTypes: ["violations"] });
        return results.violations.map(violation => ({
          id: violation.id, impact: violation.impact, help: violation.help,
          nodes: violation.nodes.slice(0, 5).map(node => node.target.join(" "))
        }));
      });
      assert.deepEqual(violations, [], label + " should have no axe accessibility violations: " + JSON.stringify(violations));
    }

    await audit("Editor (XP shell, desktop)");
    await page.locator("#helpBtn").click();
    await audit("Studio guide modal");
    await page.locator("#helpWhatsNew").click();
    await audit("What's new modal");
    await page.keyboard.press("Escape");
    await page.locator("#helpBtn").click();
    await page.locator("#helpTour").click();
    await page.waitForFunction(() => window.__tgrmTourStatus?.().active === true);
    await audit("Interactive tour");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__tgrmTourStatus?.().active === false);
    await page.locator("#helpBtn").click();
    await page.locator("#helpHotkeys").click();
    await page.waitForFunction(() => !document.querySelector("#hotkeysModal").classList.contains("hidden"));
    await audit("Hotkeys settings modal");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("#hotkeysModal").classList.contains("hidden"));
    await page.locator('.topnav [data-mode="presets"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#presetGrid .preset").length > 0);
    await audit("Preset catalogue");
    await page.locator('.topnav [data-mode="live"]').click();
    await page.waitForFunction(() => document.body.dataset.mode === "live");
    await audit("Live Camera idle state");
    await page.locator('.topnav [data-mode="editor"]').click();
    await page.locator("#themeMenu > summary").click();
    await page.locator("#shellPicker").selectOption("studio");
    await page.keyboard.press("Escape");
    // Shell switch transitions quick-step backgrounds; wait for them to settle before checking contrast.
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState === "finished" || animation.playState === "idle"), null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(250);
    await audit("Editor (modern studio theme)");
    await page.locator("#animationHelp summary").click();
    await audit("Animation guide expanded");
    await page.locator("#advancedToggle").click();
    await page.locator("#embroideryAnalyze").click();
    await page.waitForFunction(() => document.querySelector("#embroideryReport")?.textContent.includes("стежков"));
    await audit("Advanced print and embroidery tools");
    await page.locator("#topExport").click();
    await audit("Export dialog");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+K");
    await page.waitForFunction(() => !document.querySelector("#commandModal").classList.contains("hidden"));
    await audit("Command palette");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => !document.querySelector("#toast")?.classList.contains("show"), null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(200);
    await audit("Editor (mobile 390 px)");
    await page.locator("#commandBtn").click();
    await page.waitForFunction(() => !document.querySelector("#commandModal").classList.contains("hidden"));
    await audit("Command palette (mobile 390 px)");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, [], "accessibility audit should not trigger page errors");
    console.log("TGRMLither accessibility audit passed: 0 axe violations across XP, modern, modal, export, presets, Live Camera and mobile views.");
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
