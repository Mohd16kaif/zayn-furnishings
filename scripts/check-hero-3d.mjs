import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const requireWeb = createRequire(path.join(REPO_ROOT, "apps", "web", "package.json"));
const { chromium } = requireWeb("@playwright/test");
const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

const failures = [];
let checks = 0;

function pass(message) {
  checks += 1;
  console.log(`PASS ${message}`);
}

function fail(message) {
  checks += 1;
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function check(condition, message) {
  if (condition) pass(message);
  else fail(message);
}

function isExternal(url) {
  if (!/^https?:/i.test(url)) return false;
  try {
    return new URL(url).origin !== new URL(BASE_URL).origin;
  } catch {
    return true;
  }
}

async function createPage(browser, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport || { width: 1280, height: 800 },
    hasTouch: options.hasTouch || false,
    isMobile: options.isMobile || false,
    reducedMotion: options.reducedMotion || "no-preference",
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("request", (request) => {
    requests.push(request.url());
  });
  if (options.disableWebgl) {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function patched(type, ...args) {
        if (typeof type === "string" && type.toLowerCase().includes("webgl")) {
          return null;
        }
        return original.call(this, type, ...args);
      };
    });
  }
  return { context, page, consoleErrors, pageErrors, requests };
}

async function gotoHome(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded", timeout: 60_000 });
}

async function heroMetrics(page) {
  return page.evaluate(() => {
    const hero = document.querySelector(".zf-hero");
    const copy = document.querySelector(".zf-hero__copy");
    const action = document.querySelector(".zf-hero__actions");
    const cards = [...document.querySelectorAll(".zf-hero-css__card")].map((card) => {
      const rect = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      return {
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        display: style.display,
        animationName: style.animationName,
        visibility: style.visibility,
        opacity: style.opacity,
      };
    });
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    return {
      hero: rectOf(hero),
      copy: rectOf(copy),
      action: rectOf(action),
      cards,
      hasHeading: Boolean(document.querySelector("#hero-title")),
      hasPrimary: Boolean(document.querySelector(".zf-hero .zf-btn--primary")),
      hasHeroImage: Boolean(document.querySelector(".zf-hero__media img")),
      navHome: Boolean(document.querySelector(".zf-nav--home")),
      cssLayerDisplay: (() => {
        const layer = document.querySelector(".zf-hero-css");
        return layer ? getComputedStyle(layer).display : null;
      })(),
      canvasCount: document.querySelectorAll("[data-hero3d-root] canvas").length,
      ready: document.querySelector(".zf-hero-stage")?.getAttribute("data-hero3d-ready") || null,
    };
  });
}

function overlaps(a, b) {
  if (!a || !b) return false;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

async function runDesktop(browser) {
  const { context, page, consoleErrors, pageErrors, requests } = await createPage(browser, {
    viewport: { width: 1280, height: 800 },
  });
  try {
    await gotoHome(page);
    await page.locator("[data-hero3d-root] canvas").waitFor({ state: "visible", timeout: 60_000 });
    await page.waitForFunction(
      () => {
        const state = window.__hero3d?.getState?.();
        return Boolean(state && state.ready && state.frameCount > 5 && state.panels.length >= 4);
      },
      null,
      { timeout: 30_000 },
    );
    check(true, "1280: canvas exists after load");
    const metrics = await heroMetrics(page);
    check(metrics.ready === "1", "1280: stage marked hero3d ready");
    check(metrics.canvasCount === 1, "1280: exactly one hero canvas");

    const webgl = await page.evaluate(() => {
      const canvas = document.querySelector("[data-hero3d-root] canvas");
      if (!canvas) return { ok: false };
      const gl = canvas.getContext("webgl2");
      if (!gl) return { ok: false };
      return {
        ok: true,
        context: "webgl2",
        version: gl.getParameter(gl.VERSION),
        isContextLost: gl.isContextLost(),
        width: canvas.width,
        height: canvas.height,
      };
    });
    check(Boolean(webgl.ok && webgl.isContextLost === false), `1280: WebGL context ok (${webgl.version || "none"}, ${webgl.width}x${webgl.height})`);

    await page.waitForTimeout(500);
    const canvasLocator = page.locator("[data-hero3d-root] canvas");
    const frameBefore = await canvasLocator.screenshot();
    const stateBefore = await page.evaluate(() => window.__hero3d.getState());
    const box = await canvasLocator.boundingBox();
    if (!box) throw new Error("canvas bounding box missing");
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.25, { steps: 8 });
    await page.waitForTimeout(450);
    const frameAfter = await canvasLocator.screenshot();
    const stateAfter = await page.evaluate(() => window.__hero3d.getState());
    const frameChanged = !frameBefore.equals(frameAfter);
    const parallaxChanged =
      Math.abs(stateAfter.pointerSmoothX - stateBefore.pointerSmoothX) > 0.02 ||
      Math.abs(stateAfter.pointerTargetX - stateBefore.pointerTargetX) > 0.05;
    check(parallaxChanged && frameChanged, "1280: pointer move changes parallax state and rendered frame");

    const panel = stateAfter.panels[0];
    await page.mouse.move(panel.screenX, panel.screenY, { steps: 6 });
    await page.waitForTimeout(350);
    const hoverState = await page.evaluate(() => window.__hero3d.getState());
    const label = await page.evaluate(() => {
      const el = document.querySelector("[data-hero3d-root] .zf-hero-3d__label");
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        text: el.textContent || "",
        visible: el.dataset.visible === "1",
        opacity: Number(style.opacity),
        fontSize: style.fontSize,
      };
    });
    check(Boolean(hoverState.hoveredSlug && label && label.visible && label.text.trim().length > 0 && label.opacity > 0.5), `1280: hover shows readable HTML label "${label?.text || ""}"`);
    check(["grab", "pointer", "grabbing"].includes(hoverState.cursor), `1280: hover cursor is ${hoverState.cursor}`);

    const dragPanel = (await page.evaluate(() => window.__hero3d.getState())).panels[0];
    await page.mouse.move(dragPanel.screenX, dragPanel.screenY);
    await page.mouse.down();
    await page.mouse.move(dragPanel.screenX + 90, dragPanel.screenY + 35, { steps: 10 });
    await page.waitForTimeout(120);
    const midDrag = await page.evaluate(() => window.__hero3d.getState());
    await page.mouse.up();
    await page.waitForTimeout(120);
    const afterDrag = await page.evaluate(() => ({
      url: location.pathname,
      state: window.__hero3d.getState(),
    }));
    const movedPanel = midDrag.panels.find((item) => item.slug === dragPanel.slug);
    const dragMoved = Boolean(movedPanel && (Math.abs(movedPanel.offsetX) > 0.02 || Math.abs(movedPanel.offsetY) > 0.02));
    check(dragMoved, "1280: drag moves the panel");
    check(afterDrag.url === "/", "1280: drag does not navigate");
    await page.waitForTimeout(1800);
    const settled = await page.evaluate(() => window.__hero3d.getState());
    const settledPanel = settled.panels.find((item) => item.slug === dragPanel.slug);
    const easedBack = Boolean(
      settledPanel &&
        Math.abs(settledPanel.offsetX) < 0.05 &&
        Math.abs(settledPanel.offsetY) < 0.05,
    );
    check(easedBack, "1280: released panel eases back toward rest");

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const scrollBefore = await page.evaluate(() => window.scrollY);
    const freshBox = await canvasLocator.boundingBox();
    if (freshBox) {
      await page.mouse.move(freshBox.x + freshBox.width * 0.5, freshBox.y + freshBox.height * 0.5);
    }
    await page.mouse.wheel(0, 650);
    await page.waitForFunction(() => window.scrollY > 80, null, { timeout: 8_000 });
    const scrollAfter = await page.evaluate(() => window.scrollY);
    check(scrollAfter > scrollBefore + 60, `1280: wheel over canvas scrolls page (${Math.round(scrollBefore)} -> ${Math.round(scrollAfter)})`);

    await page.waitForTimeout(700);
    await page.mouse.wheel(0, 3600);
    await page.waitForFunction(
      () => {
        const s = window.__hero3d?.getState?.();
        return Boolean(
          s &&
            s.inView === false &&
            s.active === false &&
            window.scrollY > 900,
        );
      },
      null,
      { timeout: 9_000 },
    );
    await page.waitForTimeout(250);
    const offscreenA = await page.evaluate(() => window.__hero3d.getState());
    await page.waitForTimeout(500);
    const offscreenB = await page.evaluate(() => window.__hero3d.getState());
    check(
      offscreenA.frameCount === offscreenB.frameCount && offscreenB.active === false,
      "1280: rendering pauses when hero is off screen",
    );

    await page.mouse.wheel(0, -4200);
    await page.waitForFunction(
      () => {
        const s = window.__hero3d?.getState?.();
        return Boolean(
          s &&
            s.active &&
            s.inView &&
            window.scrollY < 20,
        );
      },
      null,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(500);
    const clickState = await page.evaluate(() => window.__hero3d.getState());
    const clickPanel = clickState.panels[0];
    await page.mouse.move(clickPanel.screenX, clickPanel.screenY);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForURL((url) => url.pathname === `/p/${clickPanel.slug}`, { timeout: 15_000 });
    check(new URL(page.url()).pathname === `/p/${clickPanel.slug}`, `1280: click navigates to /p/${clickPanel.slug}`);

    check(consoleErrors.length === 0, `1280: no console errors${consoleErrors.length ? ` (${consoleErrors[0].slice(0, 120)})` : ""}`);
    check(pageErrors.length === 0, `1280: no page errors${pageErrors.length ? ` (${pageErrors[0].slice(0, 120)})` : ""}`);
    const external = requests.filter(isExternal);
    check(external.length === 0, `1280: no external requests${external.length ? ` (${external[0]})` : ""}`);
  } finally {
    await context.close();
  }
}

async function runMobile(browser) {
  const { context, page, consoleErrors, requests } = await createPage(browser, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await gotoHome(page);
    await page.waitForTimeout(1800);
    const metrics = await heroMetrics(page);
    check(metrics.canvasCount === 0, "390: no canvas");
    check(!requests.some((url) => url.includes("/hero-3d.js")), "390: three.js lazy chunk never requested");
    const visibleCards = metrics.cards.filter((card) => card.display !== "none" && card.rect.width > 0);
    check(visibleCards.length >= 3 && visibleCards.length <= 4, `390: ${visibleCards.length} CSS product cards visible`);
    check(visibleCards.every((card) => card.animationName.includes("zf-hero-card-float")), "390: CSS cards use floating transform animation");
    check(visibleCards.every((card) => !overlaps(card.rect, metrics.copy) && !overlaps(card.rect, metrics.action)), "390: CSS cards do not cover hero heading or button");
    check(metrics.hasHeading && metrics.hasPrimary, "390: normal hero heading and button render");
    check(consoleErrors.length === 0, `390: no console errors${consoleErrors.length ? ` (${consoleErrors[0].slice(0, 120)})` : ""}`);
    const external = requests.filter(isExternal);
    check(external.length === 0, `390: no external requests`);
  } finally {
    await context.close();
  }
}

async function runReducedMotion(browser) {
  const { context, page, consoleErrors, requests } = await createPage(browser, {
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
  });
  try {
    await gotoHome(page);
    await page.waitForTimeout(1800);
    const metrics = await heroMetrics(page);
    check(metrics.canvasCount === 0, "reduced-motion: no canvas");
    check(!requests.some((url) => url.includes("/hero-3d.js")), "reduced-motion: three.js chunk never requested");
    const visibleCards = metrics.cards.filter((card) => card.display !== "none" && card.rect.width > 0);
    check(visibleCards.length >= 3 && visibleCards.length <= 4, "reduced-motion: CSS-only cards visible");
    check(visibleCards.every((card) => card.animationName === "none"), "reduced-motion: CSS float animation disabled");
    check(visibleCards.every((card) => !overlaps(card.rect, metrics.copy) && !overlaps(card.rect, metrics.action)), "reduced-motion: cards do not cover heading or button");
    check(consoleErrors.length === 0, "reduced-motion: no console errors");
  } finally {
    await context.close();
  }
}

async function runWebglDisabled(browser) {
  const { context, page, consoleErrors, requests } = await createPage(browser, {
    viewport: { width: 1280, height: 800 },
    disableWebgl: true,
  });
  try {
    await gotoHome(page);
    await page.waitForTimeout(2200);
    const metrics = await heroMetrics(page);
    check(metrics.canvasCount === 0, "WebGL disabled: no canvas");
    check(!requests.some((url) => url.includes("/hero-3d.js")), "WebGL disabled: three.js chunk never requested");
    check(metrics.hasHeading && metrics.hasPrimary && metrics.hasHeroImage, "WebGL disabled: normal hero renders");
    check(metrics.cssLayerDisplay === "none", "WebGL disabled: CSS cards hidden on desktop");
    check(consoleErrors.length === 0, `WebGL disabled: no console errors${consoleErrors.length ? ` (${consoleErrors[0].slice(0, 120)})` : ""}`);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

try {
  await runDesktop(browser);
  await runMobile(browser);
  await runReducedMotion(browser);
  await runWebglDisabled(browser);
} finally {
  await browser.close();
}

console.log(`\n${checks} hero-3d checks run, ${failures.length} failed`);
if (failures.length > 0) {
  process.exitCode = 1;
} else {
  console.log("All hero-3d checks passed");
}
