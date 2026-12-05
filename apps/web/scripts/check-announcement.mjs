import { chromium } from "@playwright/test";
import process from "node:process";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const ADMIN_TOKEN = process.env.ADMIN_SESSION_TOKEN || "";
const HEIGHT = 900;

const failures = [];

function pass(message) {
  console.log(`PASS ${message}`);
}

function fail(message) {
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function cookie(token) {
  return `zf_admin_session=${token}`;
}

async function adminPatch(body, expectOk = true) {
  const response = await fetch(
    `${BASE_URL}/api/admin-proxy/admin/announcement`,
    {
      method: "PATCH",
      headers: {
        cookie: cookie(ADMIN_TOKEN),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  const text = await response.text();
  let parsed = null;

  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (expectOk && !response.ok) {
    throw new Error(
      `announcement PATCH returned ${response.status}: ${text.slice(0, 200)}`,
    );
  }

  return { status: response.status, body: parsed };
}

function baseConfig(overrides = {}) {
  return {
    enabled: false,
    message: "",
    link_label: null,
    link_path: null,
    style: "gold",
    starts_at: null,
    ends_at: null,
    ...overrides,
  };
}

async function pageHtml(path = "/") {
  const response = await fetch(`${BASE_URL}${path}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { "cache-control": "no-cache" },
  });
  return response.text();
}

async function waitForAnnouncement(present, timeoutMs = 15_000) {
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    const html = await pageHtml();

    if (html.includes("zf-announce-bar") === present) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  return false;
}

async function measure(page, width) {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(`${BASE_URL}/`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page
    .waitForSelector("header.zf-nav", { timeout: 15000 })
    .catch(() => undefined);
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(250);

  return page.evaluate(() => {
    const header = document.querySelector("header.zf-nav");
    const main = document.getElementById("main");
    const bar = document.querySelector(".zf-announce-bar");
    const headerRect = header?.getBoundingClientRect() ?? null;
    const mainRect = main?.getBoundingClientRect() ?? null;

    return {
      headerHeight: headerRect ? Math.round(headerRect.height * 100) / 100 : null,
      mainTop: mainRect ? Math.round(mainRect.top * 100) / 100 : null,
      gap:
        headerRect && mainRect
          ? Math.round((mainRect.top - headerRect.bottom) * 100) / 100
          : null,
      headerVar: getComputedStyle(document.documentElement)
        .getPropertyValue("--zf-header-height")
        .trim(),
      barHeight: bar
        ? Math.round(bar.getBoundingClientRect().height * 100) / 100
        : 0,
      overflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function readBarContrast(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".zf-announce-bar");

    if (!bar) {
      return null;
    }

    const parse = (value) => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(/[, /]+/).map(Number);
      return {
        r: parts[0] ?? 0,
        g: parts[1] ?? 0,
        b: parts[2] ?? 0,
        a: parts.length > 3 ? parts[3] : 1,
      };
    };
    const channel = (value) => {
      const normalized = value / 255;
      return normalized <= 0.03928
        ? normalized / 12.92
        : Math.pow((normalized + 0.055) / 1.055, 2.4);
    };
    const luminance = (color) =>
      0.2126 * channel(color.r) +
      0.7152 * channel(color.g) +
      0.0722 * channel(color.b);
    const style = getComputedStyle(bar);
    const colour = parse(style.color);

    let node = bar;
    let background = null;

    while (node) {
      const candidate = parse(getComputedStyle(node).backgroundColor);
      if (candidate && candidate.a > 0) {
        background = candidate;
        break;
      }
      node = node.parentElement;
    }

    if (!colour || !background) {
      return null;
    }

    const first = luminance(colour);
    const second = luminance(background);
    const lighter = Math.max(first, second);
    const darker = Math.min(first, second);

    return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
  });
}

async function main() {
  if (!ADMIN_TOKEN) {
    console.error("ADMIN_SESSION_TOKEN is required for the announcement check.");
    process.exit(2);
  }

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
  });
  const page = await context.newPage();
  const hydrationMessages = [];

  page.on("console", (message) => {
    const text = message.text();

    if (/hydration|did not match|server rendered HTML/i.test(text)) {
      hydrationMessages.push(text);
    }
  });
  page.on("pageerror", (error) => {
    if (/hydration/i.test(error.message)) {
      hydrationMessages.push(error.message);
    }
  });

  try {
    // Hidden by default (and after an explicit reset).
    await adminPatch(baseConfig());
    await waitForAnnouncement(false);
    let html = await pageHtml();
    if (html.includes("zf-announce-bar")) {
      fail("announcement bar renders while disabled");
    } else {
      pass("announcement bar is hidden by default");
    }

    await page.setViewportSize({ width: 390, height: HEIGHT });
    await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(200);
    const hiddenOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    if (hiddenOverflow) {
      fail("home overflows horizontally at 390 with the bar hidden");
    } else {
      pass("no horizontal overflow at 390 with the bar hidden");
    }

    // Enable a message with a link.
    const message = `Announcement check ${Date.now().toString(36)}`;
    await adminPatch(
      baseConfig({
        enabled: true,
        message,
        link_label: "Shop new",
        link_path: "/new",
        style: "gold",
      }),
    );

    if (!(await waitForAnnouncement(true))) {
      fail("the enabled announcement never became active");
    } else {
      html = await pageHtml();
      if (html.includes(message) && html.includes('role="region"')) {
        pass("announcement bar renders server-side after enabling");
      } else {
        fail("enabled announcement is missing from the server HTML");
      }
    }

    await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
    await page
      .waitForSelector(".zf-announce-bar", { timeout: 15000 })
      .catch(() => undefined);
    await page.waitForTimeout(200);

    const barInfo = await page.evaluate(() => {
      const bar = document.querySelector(".zf-announce-bar");
      const close = document.querySelector(
        '.zf-announce-bar button[aria-label="Close announcement"]',
      );
      const link = document.querySelector(".zf-announce-bar__link");
      const closeRect = close?.getBoundingClientRect() ?? null;

      return {
        present: Boolean(bar),
        role: bar?.getAttribute("role") ?? null,
        label: bar?.getAttribute("aria-label") ?? null,
        linkHref: link?.getAttribute("href") ?? null,
        closeWidth: closeRect ? Math.round(closeRect.width) : 0,
        closeHeight: closeRect ? Math.round(closeRect.height) : 0,
        overflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });

    if (
      barInfo.present &&
      barInfo.role === "region" &&
      barInfo.label === "Announcement"
    ) {
      pass("announcement bar exposes role=region and aria-label");
    } else {
      fail(`announcement bar semantics are wrong: ${JSON.stringify(barInfo)}`);
    }

    if (barInfo.linkHref === "/new") {
      pass("announcement link uses the internal path");
    } else {
      fail(`announcement link href is ${barInfo.linkHref}`);
    }

    if (barInfo.closeWidth >= 44 && barInfo.closeHeight >= 44) {
      pass(
        `close button is ${barInfo.closeWidth}x${barInfo.closeHeight} (min 44)`,
      );
    } else {
      fail(
        `close button is ${barInfo.closeWidth}x${barInfo.closeHeight}, expected at least 44x44`,
      );
    }

    if (barInfo.overflow) {
      fail("home overflows horizontally at 390 with the bar shown");
    } else {
      pass("no horizontal overflow at 390 with the bar shown");
    }

    // Close it and confirm the dismissal survives a reload.
    await page
      .locator('.zf-announce-bar button[aria-label="Close announcement"]')
      .click();
    await page.waitForTimeout(100);
    const hiddenAfterClose = await page.evaluate(() => {
      const bar = document.querySelector(".zf-announce-bar");
      return !bar || getComputedStyle(bar).display === "none";
    });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400);
    const hiddenAfterReload = await page.evaluate(() => {
      const bar = document.querySelector(".zf-announce-bar");
      return !bar || getComputedStyle(bar).display === "none";
    });

    if (hiddenAfterClose && hiddenAfterReload) {
      pass("closing the bar is remembered across a reload");
    } else {
      fail(
        `close persistence failed (after close: ${hiddenAfterClose}, after reload: ${hiddenAfterReload})`,
      );
    }

    // A new message shows again despite the earlier dismissal.
    const nextMessage = `${message} updated`;
    await adminPatch(
      baseConfig({
        enabled: true,
        message: nextMessage,
        link_label: "Shop new",
        link_path: "/new",
        style: "gold",
      }),
    );
    if (!(await waitForAnnouncement(true))) {
      fail("the updated announcement never became active");
    } else {
      html = await pageHtml();
      if (html.includes(nextMessage)) {
        pass("a different message is shown again after a dismissal");
      } else {
        fail("the updated message is missing from the server HTML");
      }
    }

    // External links are rejected.
    const rejected = await adminPatch(
      baseConfig({ link_path: "https://example.com/sale" }),
      false,
    );
    if (
      rejected.status === 400 &&
      rejected.body?.fields?.link_path
    ) {
      pass("external link paths are rejected with an inline field error");
    } else {
      fail(
        `external link was not rejected: ${rejected.status} ${JSON.stringify(
          rejected.body,
        )}`,
      );
    }

    // An end date in the past hides the bar.
    await adminPatch(
      baseConfig({
        enabled: true,
        message: "Ended announcement",
        ends_at: "2020-01-01T00:00:00.000Z",
        style: "gold",
      }),
    );
    if (!(await waitForAnnouncement(false))) {
      fail("the bar stayed active after its end date");
    } else {
      html = await pageHtml();
      if (html.includes("Ended announcement")) {
        fail("expired announcement is still present in the HTML");
      } else {
        pass("the bar disappears after its end date");
      }
    }

    // Contrast for all three styles in light and dark themes.
    const ratios = {};

    for (const style of ["gold", "walnut", "ivory"]) {
      await adminPatch(
        baseConfig({
          enabled: true,
          message: `Style check ${style}`,
          style,
        }),
      );

      if (!(await waitForAnnouncement(true))) {
        fail(`the ${style} announcement never became active`);
        continue;
      }

      await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
      await page
        .waitForSelector(".zf-announce-bar", { timeout: 15000 })
        .catch(() => undefined);
      await page.waitForTimeout(200);

      const light = await readBarContrast(page);
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-zf-theme", "dark");
      });
      await page.waitForTimeout(300);
      const dark = await readBarContrast(page);

      ratios[style] = { light, dark };

      if ((light ?? 0) >= 4.5 && (dark ?? 0) >= 4.5) {
        pass(
          `${style} contrast light ${light} / dark ${dark} (>= 4.5)`,
        );
      } else {
        fail(
          `${style} contrast light ${light} / dark ${dark} is below 4.5`,
        );
      }
    }

    console.log(`Contrast ratios: ${JSON.stringify(ratios)}`);

    // Header offset measurement with the bar on and off.
    const on = {};
    for (const width of [390, 1280]) {
      on[width] = await measure(page, width);
    }

    await adminPatch(baseConfig());
    await waitForAnnouncement(false);

    const off = {};
    for (const width of [390, 1280]) {
      off[width] = await measure(page, width);
    }

    console.log(
      `Header gap (bar on): ${JSON.stringify(on)}`,
    );
    console.log(
      `Header gap (bar off): ${JSON.stringify(off)}`,
    );

    for (const width of [390, 1280]) {
      if (on[width].gap !== off[width].gap) {
        fail(
          `header gap changed with the bar at ${width}: on ${on[width].gap}, off ${off[width].gap}`,
        );
      } else if (on[width].overflow) {
        fail(`home overflows at ${width} with the bar on`);
      } else {
        pass(
          `header gap stays ${on[width].gap}px at ${width} (bar ${on[width].barHeight}px tall when shown)`,
        );
      }
    }

    await page.waitForTimeout(500);

    if (hydrationMessages.length === 0) {
      pass(
        "no hydration warning with the bar open, closed or after a message change",
      );
    } else {
      fail(
        `hydration warning detected: ${hydrationMessages
          .slice(0, 3)
          .join(" | ")}`,
      );
    }
  } finally {
    await adminPatch(baseConfig()).catch(() => undefined);
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }

  console.log("\nAnnouncement bar results:");
  if (failures.length > 0) {
    console.log(`FAIL ${failures.length} announcement check(s)`);
    process.exitCode = 1;
  } else {
    console.log("PASS: announcement bar checks.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
