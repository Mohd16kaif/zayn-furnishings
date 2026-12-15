import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");
const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);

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

async function prepareCard(page) {
  await page.goto(`${BASE_URL}/`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  const card = page.locator("#featured .zf-product").first();
  await card.waitFor({ state: "visible", timeout: 45_000 });
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const element = document.querySelector("#featured .zf-product");
    element?.scrollIntoView({ block: "center", inline: "start" });
  });
  await page.waitForTimeout(400);
  const media = card.locator(".zf-product__media").first();
  const box = await media.boundingBox();

  if (!box) {
    throw new Error("featured card media has no bounding box");
  }

  return {
    card,
    link: card.locator("a.zf-product__link").first(),
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}

async function expectNavigation(page, slug, label) {
  try {
    await page.waitForURL((url) => url.pathname === `/p/${slug}`, {
      timeout: 10_000,
    });
    pass(`${label} navigates to /p/${slug}`);
  } catch {
    fail(`${label} did not navigate to /p/${slug} (at ${page.url()})`);
  }
}

const browser = await chromium.launch();

try {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await desktop.newPage();
    const { link, x, y } = await prepareCard(page);
    const href = await link.getAttribute("href");
    const slug = href?.split("/").pop();

    if (!slug) {
      fail("featured card link has no product slug");
    } else {
      const track = page.locator("#featured .zf-carousel");
      const before = await track.evaluate((element) => element.scrollLeft);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 350, y, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(500);
      const after = await track.evaluate((element) => element.scrollLeft);
      const stillHome = new URL(page.url()).pathname === "/";

      if (after !== before) {
        pass(`desktop drag scrolls the featured carousel (${before} -> ${after})`);
      } else {
        fail("desktop drag did not scroll the featured carousel");
      }

      if (stillHome) {
        pass("desktop drag does not navigate");
      } else {
        fail(`desktop drag navigated to ${page.url()}`);
      }

      await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
      const fresh = await prepareCard(page);
      const freshHref = await fresh.link.getAttribute("href");
      const freshSlug = freshHref?.split("/").pop();
      await page.mouse.click(fresh.x, fresh.y);
      await expectNavigation(page, freshSlug, "desktop click on featured card");
    }
  } finally {
    await desktop.close();
  }

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await mobile.newPage();
    const { link, x, y } = await prepareCard(page);
    const href = await link.getAttribute("href");
    const slug = href?.split("/").pop();

    if (!slug) {
      fail("featured card link has no product slug");
    } else {
      await page.touchscreen.tap(x, y);
      await expectNavigation(page, slug, "mobile tap on featured card");
    }
  } finally {
    await mobile.close();
  }
} finally {
  await browser.close();
}

console.log(`\n${checks} featured card click checks run, ${failures.length} failed`);

if (failures.length > 0) {
  process.exitCode = 1;
} else {
  console.log("All featured card click checks passed");
}
