import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  SERVED_BRAND_ALLOW_LIST,
} from "./brand-allow-list.mjs";
import {
  adminRequest,
  createThrowawayCatalog,
  deleteCategory,
  mintDevSession,
} from "./lib/dev-catalog.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/+$/, "");
let ADMIN_TOKEN = process.env.ADMIN_SESSION_TOKEN || "";
const CLOSED_STORE = process.env.EXPECT_CLOSED === "1";
const WIDTHS = [360, 390, 1280];
const HERO_WIDTHS = [360, 390, 430, 768];
const HEIGHT = 900;
const SITE_NAME = "K&M Furniture Gallery";
const BRAND = SITE_NAME;
const OLD_PUBLIC_BRAND_PATTERNS = [
  { label: "Zayn", pattern: /zayn/gi },
  {
    label: "kandmfurniture",
    pattern: /kandmfurniture(?!\.com)/gi,
  },
  {
    label: "K&M Furniture (old)",
    pattern: /k(?:\s+|&amp;|&)\s*m(?!\s+furniture\s+gallery\b)(?:\s+furniture)?/gi,
  },
];

const FIXED_PUBLIC_PATHS = [
  "/",
  "/about",
  "/contact",
  "/faq",
  "/delivery",
  "/returns",
  "/privacy",
  "/terms",
  "/accessibility",
  "/new",
  "/sale",
  "/search",
  "/search?q=sofa",
  "/cart",
  "/checkout",
  "/account",
  "/wishlist",
  "/order/ZF-000000",
  "/404",
];

const NOINDEX_PATHS = [
  "/about",
  "/contact",
  "/faq",
  "/delivery",
  "/returns",
  "/privacy",
  "/terms",
  "/accessibility",
  "/search",
  "/search?q=sofa",
  "/cart",
  "/checkout",
  "/account",
  "/wishlist",
  "/order/ZF-000000",
  "/404",
];

const ADMIN_PATHS = ["/admin", "/admin/products", "/admin/settings"];

const FORBIDDEN_TEXT = [
  "design-preview",
  "SAMPLE",
  "example.com",
  "Easy returns",
  "white-glove",
  "lorem",
  "555-",
];

const failures = [];
const warnings = [];

function fail(message) {
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function pass(message) {
  console.log(`PASS ${message}`);
}

function warn(message) {
  warnings.push(message);
  console.log(`WARN ${message}`);
}

function unique(values) {
  return Array.from(new Set(values));
}

function pathOf(url) {
  try {
    const parsed = new URL(url, BASE_URL);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

async function fetchText(url, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "storefront-launch-basics/1.0" },
    });

    return {
      status: response.status,
      contentType: response.headers.get("content-type") || "",
      xRobotsTag: response.headers.get("x-robots-tag") || "",
      headers: Object.fromEntries(response.headers.entries()),
      body: await response.text(),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, timeoutMs = 30000) {
  const result = await fetchText(url, timeoutMs);

  if (result.status === null) {
    return { ...result, data: null };
  }

  try {
    return { ...result, data: JSON.parse(result.body) };
  } catch {
    return { ...result, data: null };
  }
}

function flattenCategories(nodes) {
  const flat = [];

  for (const node of nodes ?? []) {
    flat.push(node);
    flat.push(...flattenCategories(node.children));
  }

  return flat;
}

async function waitFor(predicate, timeoutMs = 75_000, intervalMs = 2_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await predicate()) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  return false;
}

async function sitemapRoutes() {
  const result = await fetchText(`${BASE_URL}/sitemap.xml`);
  const routes = [...result.body.matchAll(/<loc>(.*?)<\/loc>/g)]
    .map((match) => pathOf(match[1].replaceAll("&amp;", "&")))
    .filter(Boolean);

  return { result, routes: unique(routes) };
}

async function readMetadata(page, pathName) {
  const response = await page.goto(`${BASE_URL}${pathName}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  return page.evaluate(() => {
    const meta = (name) =>
      document
        .querySelector(`meta[name="${name}"]`)
        ?.getAttribute("content") || "";
    const property = (name) =>
      document
        .querySelector(`meta[property="${name}"]`)
        ?.getAttribute("content") || "";
    const canonical =
      document.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
      "";
    const iconHrefs = Array.from(
      document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]'),
    ).map((link) => link.getAttribute("href") || "");
    const appleHrefs = Array.from(
      document.querySelectorAll('link[rel="apple-touch-icon"]'),
    ).map((link) => link.getAttribute("href") || "");
    const jsonLdBlocks = Array.from(
      document.querySelectorAll('script[type="application/ld+json"]'),
    )
      .map((script) => script.textContent || "")
      .filter(Boolean);
    const jsonLd = jsonLdBlocks.join("\n");

    return {
      status: undefined,
      title: document.title,
      description: meta("description"),
      robots: `${meta("robots")} ${meta("googlebot")}`.trim(),
      canonical,
      h1Count: document.querySelectorAll("h1").length,
      ogTitle: property("og:title"),
      ogDescription: property("og:description"),
      ogSiteName: property("og:site_name"),
      ogImage: property("og:image"),
      twitterCard: meta("twitter:card"),
      appleMobileWebAppTitle: meta("apple-mobile-web-app-title"),
      iconHrefs,
      appleHrefs,
      jsonLd,
      jsonLdBlocks,
      bodyText: document.body?.innerText || "",
    };
  }).then((data) => ({
    ...data,
    status: response?.status() ?? null,
  }));
}

function servedBrandAllowed(snippet) {
  return SERVED_BRAND_ALLOW_LIST.some((entry) =>
    new RegExp(entry.pattern, entry.flags ?? "i").test(snippet),
  );
}

function scanBrandText(source, label) {
  let found = 0;
  const text = String(source ?? "");

  for (const { label: name, pattern } of OLD_PUBLIC_BRAND_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const start = Math.max(0, match.index - 50);
      const snippet = text
        .slice(start, match.index + 50)
        .replace(/\s+/g, " ")
        .trim();

      if (!servedBrandAllowed(snippet)) {
        fail(`old brand "${name}" found in ${label}: "${snippet}"`);
        found += 1;
      }
    }
  }

  return found;
}

async function checkBrandSurface(page, routes, { closed }) {
  const failuresBefore = failures.length;
  const scanRoutes = unique([
    ...routes,
    "/sitemap.xml",
    "/robots.txt",
    "/manifest.webmanifest",
    "/site.webmanifest",
  ]);

  for (const route of scanRoutes) {
    const isManifest =
      route.endsWith(".webmanifest") || route.endsWith("manifest.json");

    if (isManifest) {
      const manifest = await fetchText(`${BASE_URL}${route}`);

      if (manifest.status !== 200) {
        continue;
      }

      scanBrandText(manifest.body, `${route} manifest`);
      for (const [name, value] of Object.entries(manifest.headers)) {
        scanBrandText(value, `${route} header ${name}`);
      }
      continue;
    }

    if (route === "/sitemap.xml" || route === "/robots.txt") {
      const result = await fetchText(`${BASE_URL}${route}`);

      if (result.status === 200) {
        scanBrandText(result.body, route);
      }

      for (const [name, value] of Object.entries(result.headers)) {
        scanBrandText(value, `${route} header ${name}`);
      }
      continue;
    }

    const meta = await readMetadata(page, route);
    const values = [
      meta.title,
      meta.description,
      meta.robots,
      meta.canonical,
      meta.ogTitle,
      meta.ogDescription,
      meta.ogSiteName,
      meta.ogImage,
      meta.twitterCard,
      meta.appleMobileWebAppTitle,
      meta.jsonLd,
      meta.bodyText,
      ...meta.iconHrefs,
      ...meta.appleHrefs,
    ];

    for (const value of values) {
      scanBrandText(value, route);
    }

    for (const block of meta.jsonLdBlocks) {
      try {
        JSON.parse(block);
      } catch {
        fail(`${route} has invalid JSON-LD`);
      }

      if (
        SITE_NAME.includes("&") &&
        block.includes(SITE_NAME.replace("&", "&amp;"))
      ) {
        fail(`${route} JSON-LD HTML-escapes the brand ampersand`);
      }
    }

    const result = await fetchText(`${BASE_URL}${route}`);

    for (const [name, value] of Object.entries(result.headers)) {
      scanBrandText(value, `${route} header ${name}`);
    }
  }

  if (!closed) {
    await page.goto(`${BASE_URL}/`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const brandText = (
      (await page
        .locator(".zf-nav .zf-brand__text")
        .first()
        .textContent()) ?? ""
    ).trim();

    if (brandText !== SITE_NAME) {
      fail(
        `header brand text is "${brandText}", expected "${SITE_NAME}"`,
      );
    } else {
      pass(`header brand text is ${SITE_NAME}`);
    }

    const mark = page.locator(".zf-nav .zf-brand__mark").first();

    if ((await mark.count()) === 0) {
      fail("header brand mark is missing");
    } else {
      const alt = await mark.getAttribute("alt");
      const width = await mark.getAttribute("width");
      const height = await mark.getAttribute("height");

      if (alt !== SITE_NAME) {
        fail(`header brand mark alt is "${alt}", expected "${SITE_NAME}"`);
      } else if (!width || !height) {
        fail("header brand mark is missing explicit width/height");
      } else {
        pass(
          `header brand mark has alt "${SITE_NAME}" and ${width}x${height}`,
        );
      }
    }

    const homeMeta = await readMetadata(page, "/");

    if (homeMeta.ogSiteName !== SITE_NAME) {
      fail(
        `home og:site_name is "${homeMeta.ogSiteName}", expected "${SITE_NAME}"`,
      );
    } else {
      pass(`home og:site_name is ${SITE_NAME}`);
    }

    if (homeMeta.appleMobileWebAppTitle !== SITE_NAME) {
      fail(
        `home apple-mobile-web-app-title is "${homeMeta.appleMobileWebAppTitle}", expected "${SITE_NAME}"`,
      );
    } else {
      pass(`home apple-mobile-web-app-title is ${SITE_NAME}`);
    }
  } else {
    const home = await fetchText(`${BASE_URL}/`);
    const escapedSiteName = SITE_NAME.replace("&", "&amp;");

    if (!home.body.includes(escapedSiteName)) {
      fail(`Coming soon does not show ${SITE_NAME}`);
    } else {
      pass(`Coming soon shows ${SITE_NAME}`);
    }
  }

  if (failures.length === failuresBefore) {
    pass(
      `no old brand found in served output (${closed ? "closed" : "open"} mode)`,
    );
  }
}

async function checkIcons() {
  const expected = [
    ["/favicon.ico", ["image/x-icon", "image/vnd.microsoft.icon"]],
    ["/icon.svg", ["image/svg+xml"]],
    ["/icon.png", ["image/png"]],
    ["/apple-icon.png", ["image/png"]],
  ];

  for (const [iconPath, expectedTypes] of expected) {
    const result = await fetchText(`${BASE_URL}${iconPath}`);

    if (result.status !== 200) {
      fail(`${iconPath} returned ${result.status}`);
      continue;
    }

    const type = result.contentType.split(";")[0].trim().toLowerCase();

    if (!expectedTypes.includes(type)) {
      fail(
        `${iconPath} content type is ${type}, expected ${expectedTypes.join(" or ")}`,
      );
    } else {
      pass(`${iconPath} returned 200 ${type}`);
    }
  }
}

async function checkViewportAndSafeArea(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
  });
  const page = await context.newPage();

  try {
    await page.goto(`${BASE_URL}/`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const viewportMeta = await page
      .locator('meta[name="viewport"]')
      .getAttribute("content");

    if (!viewportMeta?.includes("viewport-fit=cover")) {
      fail(
        `viewport meta is "${viewportMeta}", expected viewport-fit=cover`,
      );
    } else {
      pass("viewport meta contains viewport-fit=cover");
    }
  } finally {
    await context.close();
  }

  checkSafeAreaSource();
}

function checkPublicImageSizes() {
  const roots = [
    path.join(REPO_ROOT, "apps", "web", "public", "images"),
    path.join(REPO_ROOT, "apps", "web", "public", "brand"),
  ];
  const oversized = [];
  let count = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        walk(full);
      } else {
        count += 1;
        const bytes = statSync(full).size;

        if (bytes > 300 * 1024) {
          const relative = path
            .relative(REPO_ROOT, full)
            .replace(/\\/g, "/");
          oversized.push(`${relative} (${Math.round(bytes / 1024)} KB)`);
        }
      }
    }
  };

  for (const root of roots) {
    walk(root);
  }

  const before = failures.length;

  for (const item of oversized) {
    fail(`public image over 300 KB: ${item}`);
  }

  if (failures.length === before) {
    pass(`all ${count} public images are at most 300 KB`);
  }
}

async function collectServedCss(route) {
  const page = await fetchText(`${BASE_URL}${route}`);
  const chunks = [page.body];

  for (const match of page.body.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    chunks.push(match[1]);
  }

  const hrefs = new Set();

  for (const tag of page.body.match(/<link[^>]*>/g) ?? []) {
    if (!/rel="stylesheet"/.test(tag)) {
      continue;
    }

    const href = tag.match(/href="([^"]+)"/)?.[1];

    if (href) {
      hrefs.add(new URL(href, BASE_URL).toString());
    }
  }

  for (const href of hrefs) {
    const css = await fetchText(href);

    if (css.status === 200) {
      chunks.push(css.body);
    }
  }

  return chunks.join("\n");
}

async function checkDesignBasics() {
  const storefrontCss = await collectServedCss("/");
  const adminCss = await collectServedCss("/admin/login");
  const css = `${storefrontCss}\n${adminCss}`;
  const before = failures.length;

  if (!/font-variant-numeric\s*:\s*tabular-nums/.test(css)) {
    fail("served CSS is missing font-variant-numeric: tabular-nums");
  }

  if (!/text-wrap\s*:\s*balance/.test(css)) {
    fail("served CSS is missing text-wrap: balance");
  }

  if (!/text-wrap\s*:\s*pretty/.test(css)) {
    fail("served CSS is missing text-wrap: pretty");
  }

  if (failures.length === before) {
    pass("served CSS has tabular numbers and balanced/pretty text wrapping");
  }

  checkPublicImageSizes();
}

function robotsHeaderPass(value) {
  const lower = value.toLowerCase();

  return (
    lower.includes("noindex") &&
    lower.includes("nofollow") &&
    lower.includes("noarchive")
  );
}

async function checkClosedStore(browser) {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: HEIGHT },
  });
  const page = await context.newPage();
  let catalog = null;

  try {
    const categories = await fetchJson(`${API_URL}/api/public/categories`);
    const flatCategories = flattenCategories(categories.data);
    const category = flatCategories[0] ?? null;

    if (!category) {
      fail("closed-store checks could not find a category slug");
    }

    if (ADMIN_TOKEN) {
      try {
        catalog = await createThrowawayCatalog(BASE_URL, ADMIN_TOKEN, {
          prefix: "closed-check",
        });

        if (catalog.product?.slug) {
          await waitFor(
            async () => {
              const result = await fetchText(
                `${API_URL}/api/public/products/${catalog.product.slug}`,
              );
              return result.status === 200;
            },
            20_000,
            1_000,
          );
        }
      } catch (error) {
        fail(
          `could not create the closed-store throwaway product: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    } else {
      fail("closed-store header checks need an admin session");
    }

    const productPath = catalog?.product?.slug
      ? `/p/${catalog.product.slug}`
      : null;
    const requiredPaths = unique([
      "/",
      "/search",
      "/cart",
      "/checkout",
      "/account",
      "/sale",
      "/new",
      "/about",
      ...(category ? [`/c/${category.slug}`] : []),
      ...(productPath ? [productPath] : []),
    ]);
    const notFoundPath = "/launch-basics-missing-page";
    const headerPaths = [...requiredPaths, notFoundPath];

    for (const route of headerPaths) {
      const result = await fetchText(`${BASE_URL}${route}`);
      const expectedStatus = route === notFoundPath ? 404 : 200;

      if (result.status !== expectedStatus) {
        fail(
          `closed ${route} returned ${result.status}, expected ${expectedStatus}`,
        );
      }

      if (!robotsHeaderPass(result.xRobotsTag)) {
        fail(
          `closed ${route} X-Robots-Tag is "${result.xRobotsTag}", expected noindex, nofollow, noarchive`,
        );
      } else {
        pass(`closed ${route} carries the noindex X-Robots-Tag`);
      }
    }

    for (const route of headerPaths) {
      const routeMeta = await readMetadata(page, route);

      if (!routeMeta.robots.includes("noindex")) {
        fail(`closed ${route} page metadata is missing noindex`);
      } else {
        pass(`closed ${route} page metadata is noindex`);
      }
    }

    const closedRobots = await fetchText(`${BASE_URL}/robots.txt`);

    if (closedRobots.status !== 200) {
      fail(`closed /robots.txt returned ${closedRobots.status}`);
    }

    if (!/Disallow:\s*\/\s*(?:\r?\n|$)/i.test(closedRobots.body)) {
      fail("closed /robots.txt does not contain Disallow: /");
    } else {
      pass("closed /robots.txt disallows the whole site");
    }

    if (/Sitemap:/i.test(closedRobots.body)) {
      fail("closed /robots.txt still contains a Sitemap line");
    }

    const closedSitemap = await fetchText(`${BASE_URL}/sitemap.xml`);

    if (
      closedSitemap.status !== 404 &&
      (closedSitemap.status !== 200 || /<loc>/i.test(closedSitemap.body))
    ) {
      fail(
        `closed /sitemap.xml returned ${closedSitemap.status} with ${
          /<loc>/i.test(closedSitemap.body) ? "URLs" : "no URLs"
        }, expected 404 or an empty sitemap`,
      );
    } else {
      pass("closed /sitemap.xml is empty or missing");
    }

    const meta = await readMetadata(page, "/");

    if (meta.status !== 200) {
      fail(`closed home returned ${meta.status}`);
    }

    if (!meta.title.includes("Coming soon")) {
      fail(`closed home title is "${meta.title}", expected Coming soon`);
    }

    if (meta.title.length > 60) {
      fail(`closed home title is ${meta.title.length} characters`);
    }

    if (!meta.title.includes(SITE_NAME)) {
      fail(`closed home title does not include the store name: "${meta.title}"`);
    }

    if (meta.h1Count !== 1) {
      fail(`closed home has ${meta.h1Count} h1 elements`);
    }

    if (!meta.robots.includes("noindex")) {
      fail("closed home is missing noindex");
    }

    if (meta.description.length < 50 || meta.description.length > 160) {
      fail(`closed home description is ${meta.description.length} characters`);
    }

    if (meta.iconHrefs.length === 0) {
      fail("closed home has no icon link");
    }

    if (meta.appleHrefs.length === 0) {
      fail("closed home has no apple-touch-icon link");
    }

    await checkBrandSurface(page, headerPaths, { closed: true });
    await checkIcons();
  } finally {
    await catalog?.cleanup();
    await context.close();
  }
}

async function checkComingSoon(browser) {
  for (const width of [320, 390, 1280]) {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width, height: HEIGHT },
      });
      await context.addInitScript(
        (themeName) => {
          try {
            window.localStorage.setItem("zf-theme", themeName);
          } catch {
            // Ignore unavailable storage.
          }
        },
        theme,
      );
      const page = await context.newPage();

      try {
        await page.goto(`${BASE_URL}/`, {
          waitUntil: "domcontentloaded",
          timeout: 45000,
        });
        await page
          .locator(".zf-coming-soon")
          .first()
          .waitFor({ timeout: 20000 })
          .catch(() => undefined);
        await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
        await page.waitForTimeout(400);

        const info = await page.evaluate(() => {
          const parse = (value) => {
            if (!value) {
              return null;
            }
            const rgb = value.match(/rgba?\(([^)]+)\)/);
            if (rgb) {
              const parts = rgb[1].split(/[, /]+/).map(Number);
              return {
                r: parts[0] ?? 0,
                g: parts[1] ?? 0,
                b: parts[2] ?? 0,
                a: parts.length > 3 ? parts[3] : 1,
              };
            }
            let hex = value.trim().replace("#", "");
            if (hex.length === 3) {
              hex = hex
                .split("")
                .map((part) => part + part)
                .join("");
            }
            if (/^[0-9a-f]{6}$/i.test(hex)) {
              return {
                r: parseInt(hex.slice(0, 2), 16),
                g: parseInt(hex.slice(2, 4), 16),
                b: parseInt(hex.slice(4, 6), 16),
                a: 1,
              };
            }
            return null;
          };
          const over = (foreground, background) => {
            const alpha = foreground.a + background.a * (1 - foreground.a);
            if (alpha === 0) {
              return { r: 0, g: 0, b: 0, a: 0 };
            }
            return {
              r:
                (foreground.r * foreground.a +
                  background.r * background.a * (1 - foreground.a)) /
                alpha,
              g:
                (foreground.g * foreground.a +
                  background.g * background.a * (1 - foreground.a)) /
                alpha,
              b:
                (foreground.b * foreground.a +
                  background.b * background.a * (1 - foreground.a)) /
                alpha,
              a: alpha,
            };
          };
          const luminance = (color) => {
            const channel = (value) => {
              const normalized = value / 255;
              return normalized <= 0.03928
                ? normalized / 12.92
                : Math.pow((normalized + 0.055) / 1.055, 2.4);
            };
            return (
              0.2126 * channel(color.r) +
              0.7152 * channel(color.g) +
              0.0722 * channel(color.b)
            );
          };
          const contrast = (foreground, background) => {
            const first = luminance(foreground);
            const second = luminance(background);
            const lighter = Math.max(first, second);
            const darker = Math.min(first, second);
            return (
              Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100
            );
          };
          const backgroundOf = (element) => {
            let node = element;
            const layers = [];
            while (node && node !== document.documentElement) {
              const style = getComputedStyle(node);
              const color = parse(style.backgroundColor);
              if (color && color.a > 0) {
                layers.push(color);
              }
              node = node.parentElement;
            }
            let result = { r: 255, g: 255, b: 255, a: 1 };
            for (let index = layers.length - 1; index >= 0; index -= 1) {
              result = over(layers[index], result);
            }
            return result;
          };

          const root = document.querySelector(".zf-coming-soon");
          const h1 = root ? root.querySelector("h1") : null;
          const body = root ? root.querySelector(".zf-coming-soon__body") : null;
          const h1Style = h1 ? getComputedStyle(h1) : null;
          const bodyStyle = body ? getComputedStyle(body) : null;
          const background = body ? backgroundOf(body) : null;
          const foreground =
            bodyStyle && background
              ? over(parse(bodyStyle.color), background)
              : null;
          const themeToggle = root
            ? root.querySelector('button[aria-label^="Switch to"]')
            : null;

          return {
            hasRoot: Boolean(root),
            hasZf: Boolean(document.querySelector(".zf")),
            h1Count: document.querySelectorAll(".zf-coming-soon h1").length,
            h1Text: h1 ? h1.textContent.trim() : null,
            h1Font: h1Style ? h1Style.fontFamily : null,
            bodyFont: bodyStyle ? bodyStyle.fontFamily : null,
            contrast:
              foreground && background
                ? contrast(foreground, background)
                : null,
            themeToggle: Boolean(themeToggle),
            tailwindStone: root
              ? Array.from(root.querySelectorAll("[class]")).some((element) =>
                  /(?:^|\s)(?:bg|text|border)-stone-/.test(
                    String(element.className),
                  ),
                )
              : false,
            overflow:
              document.documentElement.scrollWidth > window.innerWidth + 1,
            theme: document.documentElement.getAttribute("data-zf-theme"),
          };
        });

        if (!info.hasRoot || !info.hasZf) {
          fail(`coming soon ${width} ${theme}: brand theme wrapper missing`);
        } else if (info.h1Count !== 1) {
          fail(`coming soon ${width} ${theme}: h1 count ${info.h1Count}`);
        } else if (!info.h1Text || !info.h1Text.includes("Coming soon")) {
          fail(`coming soon ${width} ${theme}: h1 text "${info.h1Text}"`);
        } else {
          pass(`coming soon ${width} ${theme}: single h1`);
        }

        if (!/cormorant/i.test(info.h1Font || "")) {
          fail(
            `coming soon ${width} ${theme}: heading font ${info.h1Font}`,
          );
        } else {
          pass(`coming soon ${width} ${theme}: heading uses Cormorant`);
        }

        if (!/jost/i.test(info.bodyFont || "")) {
          fail(`coming soon ${width} ${theme}: body font ${info.bodyFont}`);
        } else {
          pass(`coming soon ${width} ${theme}: body uses Jost`);
        }

        if (info.contrast === null || info.contrast < 4.5) {
          fail(
            `coming soon ${width} ${theme}: body contrast ${info.contrast}`,
          );
        } else {
          pass(
            `coming soon ${width} ${theme}: body contrast ${info.contrast}`,
          );
        }

        if (!info.themeToggle) {
          fail(`coming soon ${width} ${theme}: theme toggle missing`);
        } else {
          pass(`coming soon ${width} ${theme}: theme toggle present`);
        }

        if (info.tailwindStone) {
          fail(`coming soon ${width} ${theme}: Tailwind stone classes remain`);
        } else {
          pass(`coming soon ${width} ${theme}: no Tailwind stone classes`);
        }

        if (info.overflow) {
          fail(`coming soon ${width} ${theme}: horizontal overflow`);
        } else {
          pass(`coming soon ${width} ${theme}: no horizontal overflow`);
        }

        if (theme === "dark" && info.theme !== "dark") {
          fail(`coming soon ${width} dark: dark theme not applied`);
        } else if (theme === "light" && info.theme === "dark") {
          fail(`coming soon ${width} light: dark theme unexpectedly applied`);
        } else {
          pass(`coming soon ${width} ${theme}: theme applied`);
        }

        if (theme === "light") {
          const toggle = page
            .locator('.zf-coming-soon button[aria-label^="Switch to"]')
            .first();
          if ((await toggle.count()) > 0) {
            await toggle.click();
            await page.waitForTimeout(200);
            const nextTheme = await page.evaluate(() =>
              document.documentElement.getAttribute("data-zf-theme"),
            );
            if (nextTheme !== "dark") {
              fail(`coming soon ${width}: toggle did not switch to dark`);
            } else {
              pass(`coming soon ${width}: toggle switches to dark`);
            }
          }
        }
      } catch (error) {
        fail(
          `coming soon ${width} ${theme}: ${
            error instanceof Error ? error.message : error
          }`,
        );
      } finally {
        await context.close().catch(() => undefined);
      }
    }
  }
}

function sourceBlockHas(css, selector, needle) {
  const index = css.indexOf(selector);

  if (index < 0) {
    return false;
  }

  return css.slice(index, index + 900).includes(needle);
}

function checkSafeAreaSource() {
  const themePath = path.join(
    REPO_ROOT,
    "apps",
    "web",
    "src",
    "styles",
    "theme.css",
  );
  const adminPath = path.join(
    REPO_ROOT,
    "apps",
    "web",
    "src",
    "app",
    "admin",
    "admin.css",
  );
  const theme = readFileSync(themePath, "utf8");
  const admin = readFileSync(adminPath, "utf8");
  const checks = [
    ["header", theme, ".zf-nav {", "env(safe-area-inset-top)"],
    ["announcement", theme, ".zf-announce {", "env(safe-area-inset"],
    ["nav drawer", theme, ".zf-drawer__panel {", "env(safe-area-inset"],
    ["filter drawer", theme, ".zf-filter-drawer__panel {", "env(safe-area-inset"],
    ["search panel", theme, ".zf-search-panel {", "env(safe-area-inset"],
    ["toast", theme, ".zf-toast {", "env(safe-area-inset"],
    ["checkout summary", theme, ".zf-checkout__summary {", "env(safe-area-inset"],
    ["admin shell", admin, ".zf-admin-shell {", "env(safe-area-inset"],
  ];
  const sourceFailures = failures.length;

  for (const [label, css, selector, needle] of checks) {
    if (!sourceBlockHas(css, selector, needle)) {
      fail(
        `${label} is missing ${needle} in the CSS source (${selector})`,
      );
    }
  }

  if (failures.length === sourceFailures) {
    pass("safe-area CSS source covers header, drawers, toast and sticky bars");
  }
}

async function auditTouchTargets(page, route, width) {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(`${BASE_URL}${route}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page
    .locator("header, main, footer, form, h1")
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => undefined);
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(250);

  return page.evaluate(
    ({ route: currentRoute }) => {
      const pathFor = (element) => {
        if (!element || element === document.body) {
          return "body";
        }

        const parts = [];
        let current = element;

        for (
          let depth = 0;
          current && current !== document.body && depth < 4;
          depth += 1
        ) {
          let part = current.tagName.toLowerCase();

          if (current.id) {
            part += `#${current.id}`;
          } else if (current.classList && current.classList.length) {
            part += `.${Array.from(current.classList).slice(0, 2).join(".")}`;
          }

          parts.unshift(part);
          current = current.parentElement;
        }

        return parts.join(" > ");
      };
      const visible = (element) => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();

        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) !== 0 &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const selector =
        'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
      const failures = [];

      for (const element of document.querySelectorAll(selector)) {
        if (!visible(element)) {
          continue;
        }

        // Inline links inside running body text and consent labels are
        // exempt: enlarging them would break the line rhythm, and the text
        // itself is the target.
        if (
          element.tagName === "A" &&
          element.closest("p, label")
        ) {
          continue;
        }

        const target =
          element.matches("input.sr-only") && element.closest("label")
            ? element.closest("label")
            : element;

        if (!visible(target)) {
          continue;
        }

        const rect = target.getBoundingClientRect();

        if (rect.width < 44 || rect.height < 44) {
          failures.push({
            selector: pathFor(target),
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
            text: (
              element.getAttribute("aria-label") ||
              element.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 80),
          });
        }
      }

      return { route: currentRoute, failures: failures.slice(0, 40) };
    },
    { route },
  );
}

async function checkTouchTargets(browser, product, category) {
  const publicContext = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
  });

  try {
    await publicContext.addInitScript(
      ({ item }) => {
        window.localStorage.setItem("zf-cart", JSON.stringify([item]));
      },
      {
        item: {
          productId: product.id,
          slug: product.slug,
          name: product.name,
          price_cents: product.price_cents,
          image_url: product.primary_image_url ?? null,
          quantity: 1,
        },
      },
    );

    const page = await publicContext.newPage();
    const routes = [
      "/",
      `/c/${category.slug}`,
      `/p/${product.slug}`,
      "/cart",
      "/checkout",
      "/account",
    ];
    const touchFailures = failures.length;

    for (const route of routes) {
      const result = await auditTouchTargets(page, route, 390);

      if (result.failures.length > 0) {
        fail(
          `${route} at 390 has ${result.failures.length} target(s) under 44x44: ${JSON.stringify(
            result.failures,
          )}`,
        );
      }
    }

    if (failures.length === touchFailures) {
      pass(`all interactive targets on ${routes.length} storefront routes are at least 44x44 at 390`);
    }
  } finally {
    await publicContext.close();
  }

  if (!ADMIN_TOKEN) {
    fail("admin touch-target checks need an admin session");
    return;
  }

  const adminContext = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
  });

  try {
    await adminContext.addCookies([
      {
        name: "zf_admin_session",
        value: ADMIN_TOKEN,
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
        secure: BASE_URL.startsWith("https://"),
      },
    ]);

    const page = await adminContext.newPage();
    const routes = [
      "/admin",
      "/admin/orders",
      "/admin/products",
      "/admin/products/new",
      "/admin/categories",
      "/admin/content",
      "/admin/delivery",
      "/admin/settings",
    ];
    const touchFailures = failures.length;

    for (const route of routes) {
      const result = await auditTouchTargets(page, route, 390);

      if (result.failures.length > 0) {
        fail(
          `${route} at 390 has ${result.failures.length} target(s) under 44x44: ${JSON.stringify(
            result.failures,
          )}`,
        );
      }
    }

    if (failures.length === touchFailures) {
      pass(`all admin targets are at least 44x44 at 390`);
    }
  } finally {
    await adminContext.close();
  }
}

async function checkHeroOverlap(browser) {
  const context = await browser.newContext({
    viewport: { width: HERO_WIDTHS[0], height: HEIGHT },
  });

  try {
    const page = await context.newPage();
    const overlapFailures = failures.length;

    for (const width of HERO_WIDTHS) {
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto(`${BASE_URL}/`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await page.waitForTimeout(300);

      const result = await page.evaluate(() => {
        const hero = document.querySelector(".zf-hero");

        if (!hero) {
          return { present: false, overlaps: [] };
        }

        const visible = (element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();

          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number(style.opacity) !== 0 &&
            rect.width > 0 &&
            rect.height > 0
          );
        };
        const elements = Array.from(
          hero.querySelectorAll("a[href], button"),
        ).filter(visible);
        const overlaps = [];

        for (let index = 0; index < elements.length; index += 1) {
          for (
            let other = index + 1;
            other < elements.length;
            other += 1
          ) {
            const a = elements[index].getBoundingClientRect();
            const b = elements[other].getBoundingClientRect();
            const overlapWidth =
              Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const overlapHeight =
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

            if (overlapWidth > 2 && overlapHeight > 2) {
              overlaps.push({
                a:
                  elements[index].getAttribute("aria-label") ||
                  (elements[index].textContent || "").trim().slice(0, 40),
                b:
                  elements[other].getAttribute("aria-label") ||
                  (elements[other].textContent || "").trim().slice(0, 40),
                area: Math.round(overlapWidth * overlapHeight),
              });
            }
          }
        }

        return { present: true, overlaps };
      });

      if (result.present && result.overlaps.length > 0) {
        fail(
          `hero interactive controls overlap at ${width}: ${JSON.stringify(
            result.overlaps,
          )}`,
        );
      } else {
        pass(
          `hero has no overlapping interactive controls at ${width}${
            result.present ? "" : " (no hero on this data)"
          }`,
        );
      }
    }

    if (failures.length === overlapFailures) {
      pass("hero overlap checks passed at 360/390/430/768");
    }
  } finally {
    await context.close();
  }
}

async function checkCatalogSeo(browser) {
  let catalog = null;
  let extraEmptyCategory = null;

  if (!ADMIN_TOKEN) {
    fail("catalog SEO checks need an admin session");
    return;
  }

  try {
    const categoriesBefore = await fetchJson(
      `${API_URL}/api/public/categories`,
    );
    const flatBefore = flattenCategories(categoriesBefore.data);
    let emptyCategory =
      flatBefore.find((item) => item.product_count === 0) ?? null;

    if (!emptyCategory) {
      extraEmptyCategory = await adminRequest(
        BASE_URL,
        ADMIN_TOKEN,
        "POST",
        "/api/admin-proxy/admin/categories",
        {
          name: `empty category ${Date.now().toString(36)}`,
          is_active: true,
        },
      );
      emptyCategory = {
        slug: extraEmptyCategory.slug,
        name: extraEmptyCategory.name,
        product_count: 0,
      };
      await waitFor(
        async () => {
          const result = await fetchText(
            `${BASE_URL}/c/${emptyCategory.slug}`,
          );
          return result.status === 200;
        },
        90_000,
        2_000,
      );
    }

    catalog = await createThrowawayCatalog(BASE_URL, ADMIN_TOKEN, {
      prefix: "seo-check",
    });
    const productPath = `/p/${catalog.product.slug}`;
    const categoryPath = `/c/${catalog.category.slug}`;
    const emptyPath = `/c/${emptyCategory.slug}`;

    const ready = await waitFor(
      async () => {
        const sitemap = await sitemapRoutes();
        const [categoryPage, productPage] = await Promise.all([
          fetchText(`${BASE_URL}${categoryPath}`),
          fetchText(`${BASE_URL}${productPath}`),
        ]);

        return (
          sitemap.result.status === 200 &&
          sitemap.routes.includes(categoryPath) &&
          sitemap.routes.includes(productPath) &&
          !sitemap.routes.includes(emptyPath) &&
          categoryPage.status === 200 &&
          productPage.status === 200
        );
      },
      90_000,
      3_000,
    );

    if (!ready) {
      fail(
        "the throwaway product/category did not become reachable and indexable, or the empty category stayed in the sitemap, within 90s",
      );
    }

    const sitemap = await sitemapRoutes();

    if (!sitemap.routes.includes(categoryPath)) {
      fail(`sitemap is missing ${categoryPath}`);
    } else {
      pass(`sitemap includes the category with a product (${categoryPath})`);
    }

    if (!sitemap.routes.includes(productPath)) {
      fail(`sitemap is missing ${productPath}`);
    } else {
      pass(`sitemap includes the throwaway product (${productPath})`);
    }

    if (sitemap.routes.includes(emptyPath)) {
      fail(`sitemap includes the empty category ${emptyPath}`);
    } else {
      pass(`sitemap excludes the empty category (${emptyPath})`);
    }

    const staticContext = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1280, height: HEIGHT },
    });
    const staticPage = await staticContext.newPage();

    try {
      const emptyMeta = await readMetadata(
        staticPage,
        emptyPath,
      );

      if (emptyMeta.status !== 200) {
        fail(`empty category ${emptyPath} returned ${emptyMeta.status}`);
      }

      if (!emptyMeta.robots.includes("noindex")) {
        fail(`empty category ${emptyPath} is missing noindex`);
      } else {
        pass(`empty category ${emptyPath} is noindex`);
      }

      if (!emptyMeta.robots.includes("follow")) {
        fail(`empty category ${emptyPath} is missing follow`);
      }

      const categoryMeta = await readMetadata(
        staticPage,
        categoryPath,
      );

      if (categoryMeta.status !== 200) {
        fail(`category ${categoryPath} returned ${categoryMeta.status}`);
      }

      if (categoryMeta.robots.includes("noindex")) {
        fail(`category ${categoryPath} is still noindex with a product`);
      } else {
        pass(`category ${categoryPath} is indexable`);
      }
    } finally {
      await staticContext.close();
    }

    const openRobots = await fetchText(`${BASE_URL}/robots.txt`);

    if (!/Allow:\s*\//i.test(openRobots.body)) {
      fail("open /robots.txt does not contain Allow: /");
    }

    if (/^\s*Disallow:\s*\/\s*$/im.test(openRobots.body)) {
      fail("open /robots.txt still disallows the whole site");
    } else {
      pass("open /robots.txt is indexable and keeps admin/api disallows");
    }

    const openPaths = ["/", categoryPath, productPath, "/cart"];
    const headerFailures = failures.length;

    for (const route of openPaths) {
      const result = await fetchText(`${BASE_URL}${route}`);

      if (result.xRobotsTag) {
        fail(
          `open ${route} unexpectedly carries X-Robots-Tag "${result.xRobotsTag}"`,
        );
      }
    }

    if (failures.length === headerFailures) {
      pass("open storefront responses carry no X-Robots-Tag");
    }

    await checkTouchTargets(
      browser,
      catalog.product,
      catalog.category,
    );
  } finally {
    await catalog?.cleanup();

    if (extraEmptyCategory?.id) {
      await deleteCategory(
        BASE_URL,
        ADMIN_TOKEN,
        extraEmptyCategory.id,
      ).catch(() => undefined);
    }
  }
}

async function checkOpenStore(browser) {
  let sitemap = await sitemapRoutes();

  if (sitemap.routes.length === 0) {
    // The closed-store run can leave an empty sitemap in the route cache for
    // a few seconds after store_open is restored.
    await waitFor(
      async () => {
        sitemap = await sitemapRoutes();
        return sitemap.routes.length > 0;
      },
      90_000,
      2_000,
    );
  }

  // Other checks in this run create and delete throwaway catalog rows. The
  // sitemap data cache can keep those deleted URLs for up to a minute, so
  // wait for the sitemap to become internally consistent before asserting.
  const consistent = await waitFor(
    async () => {
      const current = await sitemapRoutes();

      if (current.result.status !== 200 || current.routes.length === 0) {
        return false;
      }

      for (const route of current.routes) {
        const result = await fetchText(`${BASE_URL}${route}`);

        if (result.status !== 200) {
          return false;
        }
      }

      return true;
    },
    90_000,
    3_000,
  );

  if (!consistent) {
    fail("sitemap still contains unreachable routes after 90s");
  } else {
    sitemap = await sitemapRoutes();
  }

  if (sitemap.result.status !== 200) {
    fail(`/sitemap.xml returned ${sitemap.result.status}`);
  }

  if (sitemap.routes.length === 0) {
    fail("sitemap has no routes");
  }

  const sitemapFailures = failures.length;

  for (const route of sitemap.routes) {
    const result = await fetchText(`${BASE_URL}${route}`);

    if (result.status !== 200) {
      fail(`sitemap route ${route} returned ${result.status}`);
    }
  }

  if (sitemap.routes.length > 0 && failures.length === sitemapFailures) {
    pass(`all ${sitemap.routes.length} sitemap routes returned 200`);
  }

  for (const removed of ["/design-preview"]) {
    const result = await fetchText(`${BASE_URL}${removed}`);

    if (result.status !== 404) {
      fail(`${removed} returned ${result.status}, expected 404`);
    } else {
      pass(`${removed} returned 404`);
    }
  }

  const wishlistResult = await fetchText(`${BASE_URL}/wishlist`);

  if (wishlistResult.status !== 200) {
    fail(`/wishlist returned ${wishlistResult.status}, expected 200`);
  } else {
    pass("/wishlist returned 200");
  }

  const staticContext = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: HEIGHT },
  });
  const staticPage = await staticContext.newPage();

  if (ADMIN_TOKEN) {
    await staticContext.addCookies([
      {
        name: "zf_admin_session",
        value: ADMIN_TOKEN,
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
        secure: BASE_URL.startsWith("https://"),
      },
    ]);
  }

  const publicPaths = unique([
    ...FIXED_PUBLIC_PATHS,
    ...sitemap.routes.filter(
      (route) =>
        route.startsWith("/p/") ||
        route.startsWith("/c/") ||
        route === "/" ||
        route === "/new" ||
        route === "/sale",
    ),
  ]);

  const titles = new Map();
  const descriptions = new Map();
  let metadataFailures = 0;

  for (const route of publicPaths) {
    const meta = await readMetadata(staticPage, route);
    const routeTitle = meta.title.trim();
    const description = meta.description.trim();
    const brandCount = routeTitle.split(BRAND).length - 1;

    if (route !== "/404" && (meta.status === null || meta.status >= 400)) {
      fail(`${route} returned ${meta.status}`);
      metadataFailures += 1;
    }

    if (!routeTitle) {
      fail(`${route} has no title`);
      metadataFailures += 1;
    } else {
      if (routeTitle.length > 60) {
        fail(`${route} title is ${routeTitle.length} characters`);
        metadataFailures += 1;
      }

      if (brandCount !== 1) {
        fail(`${route} title has brand ${brandCount} times: "${routeTitle}"`);
        metadataFailures += 1;
      }

      if (titles.has(routeTitle)) {
        fail(`${route} title duplicates ${titles.get(routeTitle)}`);
        metadataFailures += 1;
      } else {
        titles.set(routeTitle, route);
      }
    }

    if (description.length < 50 || description.length > 160) {
      fail(`${route} description is ${description.length} characters`);
      metadataFailures += 1;
    }

    if (descriptions.has(description)) {
      fail(`${route} description duplicates ${descriptions.get(description)}`);
      metadataFailures += 1;
    } else {
      descriptions.set(description, route);
    }

    if (meta.h1Count !== 1) {
      fail(`${route} has ${meta.h1Count} h1 elements`);
      metadataFailures += 1;
    }

    if (!meta.canonical) {
      fail(`${route} has no canonical`);
      metadataFailures += 1;
    } else if (
      meta.canonical.includes("?") &&
      !meta.canonical.includes("page=")
    ) {
      fail(`${route} canonical contains a non-pagination query`);
      metadataFailures += 1;
    }

    if (!meta.ogTitle || !meta.ogDescription || !meta.ogSiteName) {
      fail(`${route} is missing Open Graph basics`);
      metadataFailures += 1;
    }

    if (!meta.twitterCard) {
      fail(`${route} is missing a Twitter card`);
      metadataFailures += 1;
    }

    if (NOINDEX_PATHS.includes(route) && !meta.robots.includes("noindex")) {
      fail(`${route} is missing noindex`);
      metadataFailures += 1;
    }

    if (sitemap.routes.includes(route) && meta.robots.includes("noindex")) {
      fail(`${route} is in the sitemap but is noindex`);
      metadataFailures += 1;
    }
  }

  if (publicPaths.includes("/") && sitemap.routes.includes("/")) {
    const homeMeta = await readMetadata(staticPage, "/");
    if (homeMeta.robots.includes("noindex")) {
      fail("home is noindex");
      metadataFailures += 1;
    }
  }

  for (const route of sitemap.routes.filter(
    (route) => route.startsWith("/p/"),
  )) {
    const meta = await readMetadata(staticPage, route);

    if (meta.robots.includes("noindex")) {
      fail(`product ${route} is noindex`);
      metadataFailures += 1;
    }
  }

  for (const route of sitemap.routes.filter(
    (route) => route.startsWith("/c/"),
  )) {
    const meta = await readMetadata(staticPage, route);

    if (meta.robots.includes("noindex")) {
      fail(`category ${route} is noindex`);
      metadataFailures += 1;
    }
  }

  if (ADMIN_TOKEN) {
    for (const route of ADMIN_PATHS) {
      const meta = await readMetadata(staticPage, route);

      if (!meta.robots.includes("noindex")) {
        fail(`admin route ${route} is missing noindex`);
        metadataFailures += 1;
      }
    }
  } else {
    warn("ADMIN_SESSION_TOKEN not set; admin noindex checks skipped");
  }

  if (metadataFailures === 0) {
    pass(
      `titles, descriptions, h1, canonical, OG/Twitter and robots passed on ${publicPaths.length} public routes`,
    );
  }

  const linkMeta = await readMetadata(staticPage, "/");

  if (linkMeta.iconHrefs.length === 0) {
    fail("home has no icon link");
  }

  if (linkMeta.appleHrefs.length === 0) {
    fail("home has no apple-touch-icon link");
  }

  await checkBrandSurface(staticPage, publicPaths, { closed: false });
  await checkIcons();

  const forbiddenHits = new Map();

  for (const route of unique([
    ...publicPaths,
    ...sitemap.routes,
  ])) {
    const meta = await readMetadata(staticPage, route);

    for (const forbidden of FORBIDDEN_TEXT) {
      if (meta.bodyText.includes(forbidden)) {
        const existing = forbiddenHits.get(forbidden) || [];
        if (existing.length < 5) {
          existing.push(route);
        }
        forbiddenHits.set(forbidden, existing);
      }
    }
  }

  for (const [forbidden, routes] of forbiddenHits) {
    fail(
      `storefront text "${forbidden}" found on ${routes.join(", ")}${routes.length >= 5 ? " (first 5)" : ""}`,
    );
  }

  if (forbiddenHits.size === 0) {
    pass("no forbidden storefront strings found");
  }

  const footerMeta = await staticPage.evaluate(() => {
    const footer = document.querySelector("footer.zf-footer");

    if (!footer) {
      return null;
    }

    const links = Array.from(footer.querySelectorAll("a[href]")).map(
      (link) => link.getAttribute("href") || "",
    );
    const columns = Array.from(
      footer.querySelectorAll(".zf-footer__col"),
    ).map((column) => ({
      heading: column.querySelector("h3")?.textContent?.trim() || "",
      links: column.querySelectorAll("a[href]").length,
    }));
    const social = footer.querySelectorAll(".zf-footer__social").length;

    return { links, columns, social };
  });

  if (!footerMeta) {
    fail("footer not found");
  } else {
    const duplicates = footerMeta.links.filter(
      (href, index) => footerMeta.links.indexOf(href) !== index,
    );

    if (duplicates.length > 0) {
      fail(`footer has duplicate hrefs: ${unique(duplicates).join(", ")}`);
    }

    if (footerMeta.links.some((href) => !href || href === "#")) {
      fail("footer has an empty or # href");
    }

    if (footerMeta.social > 0) {
      fail("footer still has a social block");
    }

    if (
      footerMeta.columns.some(
        (column) => !column.heading || column.links === 0,
      )
    ) {
      fail("footer has an empty or orphaned column");
    }

    if (
      duplicates.length === 0 &&
      !footerMeta.links.some((href) => !href || href === "#") &&
      footerMeta.social === 0 &&
      !footerMeta.columns.some(
        (column) => !column.heading || column.links === 0,
      )
    ) {
      pass("footer links are unique and no social/empty hrefs remain");
    }
  }

  await staticContext.close();

  const liveContext = await browser.newContext({
    viewport: { width: WIDTHS[0], height: HEIGHT },
  });
  const livePage = await liveContext.newPage();
  const overflowPaths = ["/", "/cart"];
  const categoryPath = sitemap.routes.find((route) =>
    route.startsWith("/c/"),
  );
  const productPath = sitemap.routes.find((route) =>
    route.startsWith("/p/"),
  );

  if (categoryPath) {
    overflowPaths.push(categoryPath);
  }

  if (productPath) {
    overflowPaths.push(productPath);
  }

  const overflowFailures = failures.length;

  for (const route of overflowPaths) {
    for (const width of WIDTHS) {
      await livePage.setViewportSize({ width, height: HEIGHT });
      await livePage.goto(`${BASE_URL}${route}`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await livePage
        .waitForSelector("header.zf-nav", { timeout: 15000 })
        .catch(() => undefined);
      await livePage.evaluate(() => document.fonts?.ready).catch(() => undefined);
      await livePage.waitForTimeout(150);

      const metrics = await livePage.evaluate(() => {
        const viewportWidth = window.innerWidth;
        const offline = document.documentElement.scrollWidth > viewportWidth;
        const offenders = offline
          ? Array.from(document.querySelectorAll("body *"))
              .map((element) => ({
                element,
                rect: element.getBoundingClientRect(),
              }))
              .filter(({ element, rect }) => {
                const style = window.getComputedStyle(element);
                return (
                  style.display !== "none" &&
                  style.visibility !== "hidden" &&
                  rect.width > 0 &&
                  rect.right > viewportWidth + 1
                );
              })
              .slice(0, 3)
              .map(({ element, rect }) => ({
                tag: element.tagName.toLowerCase(),
                className:
                  typeof element.className === "string"
                    ? element.className
                    : "",
                right: Math.round(rect.right),
              }))
          : [];

        return {
          overflow: document.documentElement.scrollWidth > viewportWidth,
          offenders,
          wishlistLinks: document.querySelectorAll(
            'footer a[href="/wishlist"]',
          ).length,
        };
      });

      if (metrics.overflow) {
        fail(
          `${route} overflows at ${width}: ${JSON.stringify(metrics.offenders)}`,
        );
      }

      if (metrics.wishlistLinks > 0) {
        fail(`${route} shows a footer wishlist link at ${width}`);
      }
    }
  }

  if (failures.length === overflowFailures) {
    pass(
      `horizontal overflow and footer wishlist checks at ${WIDTHS.join("/")}`,
    );
  }

  const headerFailures = failures.length;

  for (const width of WIDTHS) {
    await livePage.setViewportSize({ width, height: HEIGHT });
    await livePage.goto(`${BASE_URL}/`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await livePage
      .waitForSelector("header.zf-nav", { timeout: 15000 })
      .catch(() => undefined);
    await livePage.waitForTimeout(150);

    const header = await livePage.evaluate(() => {
      const visible = (element) => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) !== 0 &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const icons = Array.from(
        document.querySelectorAll(".zf-nav__actions .zf-icon-btn"),
      )
        .filter(visible)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label: element.getAttribute("aria-label") || "",
            left: rect.left,
            right: rect.right,
          };
        })
        .sort((a, b) => a.left - b.left);
      const gaps = icons.slice(1).map((icon, index) =>
        Math.round(icon.left - icons[index].right),
      );

      return {
        icons,
        gaps,
        wishlist: document.querySelectorAll(
          'header a[href="/wishlist"]',
        ).length,
      };
    });

    if (header.wishlist !== 1) {
      fail(
        `header wishlist link count at ${width}: ${header.wishlist}, expected 1`,
      );
    }

    if (header.gaps.some((gap) => gap > 8 || gap < -1)) {
      fail(`header icon gap at ${width}: ${JSON.stringify(header.gaps)}`);
    }
  }

  if (failures.length === headerFailures) {
    pass("header icon spacing is clean with wishlist at all widths");
  }

  await liveContext.close();

  await checkHeroOverlap(browser);
  await checkCatalogSeo(browser);
}

async function main() {
  if (!ADMIN_TOKEN) {
    ADMIN_TOKEN = mintDevSession() ?? "";
  }

  if (!ADMIN_TOKEN) {
    fail(
      "Could not mint a dev admin session for the catalog checks. Run this check through pnpm check:e2e.",
    );
  }

  const browser = await chromium.launch();

  try {
    await checkViewportAndSafeArea(browser);
    await checkDesignBasics();

    if (CLOSED_STORE) {
      await checkClosedStore(browser);
      await checkComingSoon(browser);
    } else {
      await checkOpenStore(browser);
    }
  } finally {
    await browser.close();
  }

  console.log("\nLaunch basics results:");
  console.log(
    `${failures.length === 0 ? "PASS" : "FAIL"} launch basics`,
  );
  console.log(`failures: ${failures.length}`);
  console.log(`warnings: ${warnings.length}`);

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
