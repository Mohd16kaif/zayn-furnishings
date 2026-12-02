import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  REPO_ROOT,
  adminRequest,
  mintDevSession,
  uniqueSuffix,
} from "./lib/dev-catalog.mjs";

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
const DATE = new Date();
const DATE_LABEL = `${DATE.getFullYear()}-${String(DATE.getMonth() + 1).padStart(
  2,
  "0",
)}-${String(DATE.getDate()).padStart(2, "0")}`;
const OUT_DIR = path.join(REPO_ROOT, "reports", `${DATE_LABEL}-design-review`);
const JSON_PATH = path.join(OUT_DIR, `${DATE_LABEL}-design-review.json`);
const WIDTHS = [390, 1280];
const THEMES = ["light", "dark"];
const HEIGHT = 900;
const ADMIN_COOKIE = "zf_admin_session";
const HOME_IMG_DIR = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "images",
  "home",
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(message) {
  console.error(`[design-review] ${message}`);
}

function adminJson(token, method, relativePath, data) {
  return adminRequest(
    BASE_URL,
    token,
    method,
    `/api/admin-proxy${relativePath}`,
    data,
  );
}

async function uploadProductImage(token, productId, fileName) {
  const buffer = readFileSync(path.join(HOME_IMG_DIR, fileName));
  const form = new FormData();
  form.append("files", new Blob([buffer], { type: "image/jpeg" }), fileName);
  const response = await fetch(
    `${BASE_URL}/api/admin-proxy/admin/products/${productId}/images`,
    {
      method: "POST",
      headers: { cookie: `${ADMIN_COOKIE}=${token}` },
      body: form,
    },
  );

  if (!response.ok) {
    throw new Error(
      `image upload ${fileName} returned ${response.status}: ${(
        await response.text()
      ).slice(0, 200)}`,
    );
  }

  return response.json();
}

async function createCatalog(token) {
  const suffix = uniqueSuffix();
  const category = await adminJson(token, "POST", "/admin/categories", {
    name: `Review Collection ${suffix}`,
    is_active: true,
  });

  const categoriesResponse = await fetch(`${API_URL}/api/public/categories`, {
    cache: "no-store",
  });
  const tree = await categoriesResponse.json();
  const bySlug = new Map();

  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      bySlug.set(node.slug, node);
      walk(node.children);
    }
  };
  walk(tree);

  const living = bySlug.get("living-room");
  const bedroom = bySlug.get("bedroom");

  const specs = [
    {
      key: "chair",
      name: `Review Lounge Chair ${suffix}`,
      price: 89000,
      sale: 69000,
      material: "Linen",
      color: "Bone",
      file: "room-living.jpg",
      categoryId: living?.id ?? category.id,
      featured: true,
    },
    {
      key: "sofa",
      name: `Review Three Seat Sofa ${suffix}`,
      price: 189000,
      material: "Wool",
      color: "Sage",
      file: "room-living.jpg",
      categoryId: living?.id ?? category.id,
      featured: true,
    },
    {
      key: "table",
      name: `Review Dining Table ${suffix}`,
      price: 129000,
      material: "Oak",
      color: "Natural",
      file: "room-dining.jpg",
      categoryId: category.id,
      featured: true,
    },
    {
      key: "bed",
      name: `Review Platform Bed ${suffix}`,
      price: 149000,
      material: "Oak",
      color: "Walnut",
      file: "room-bedroom.jpg",
      categoryId: bedroom?.id ?? category.id,
      featured: true,
    },
    {
      key: "desk",
      name: `Review Writing Desk ${suffix}`,
      price: 79000,
      material: "Ash",
      color: "Graphite",
      file: "room-office.jpg",
      categoryId: category.id,
      featured: false,
    },
    {
      key: "rug",
      name: `Review Wool Rug ${suffix}`,
      price: 49000,
      sale: 39000,
      material: "Wool",
      color: "Sable",
      file: "hero-1.jpg",
      categoryId: category.id,
      featured: false,
    },
  ];

  const products = [];

  for (const spec of specs) {
    const product = await adminJson(token, "POST", "/admin/products", {
      name: spec.name,
      description:
        "A review-only product used to capture the storefront with realistic content.",
      price_cents: spec.price,
      ...(spec.sale ? { sale_price_cents: spec.sale } : {}),
      sku: `REV-${suffix}-${spec.key}`.toUpperCase().slice(0, 100),
      stock_qty: 8,
      low_stock_threshold: 2,
      status: "active",
      category_id: spec.categoryId,
      is_featured: spec.featured,
      material: spec.material,
      color: spec.color,
      width_in: 80,
      depth_in: 34,
      height_in: 32,
      weight_lb: 120,
    });

    await uploadProductImage(token, product.id, spec.file);
    products.push(product);
    log(`created review product ${spec.key}`);
  }

  return {
    suffix,
    category,
    products,
    async cleanup() {
      for (const product of products) {
        await adminJson(
          token,
          "DELETE",
          `/admin/products/${product.id}`,
        ).catch(() => undefined);
      }
      await adminJson(
        token,
        "DELETE",
        `/admin/categories/${category.id}`,
      ).catch(() => undefined);
    },
  };
}

function measurePageInBrowser(payload) {
  const { selectors } = payload;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  function parseColor(value) {
    if (!value || value === "transparent") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    context.clearRect(0, 0, 1, 1);
    context.fillStyle = "#000000";
    context.fillStyle = value;
    const normalized = context.fillStyle;

    if (typeof normalized !== "string") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    if (normalized.startsWith("#")) {
      const hex = normalized.slice(1);
      const expanded =
        hex.length === 3
          ? hex
              .split("")
              .map((part) => part + part)
              .join("")
          : hex;
      return {
        r: parseInt(expanded.slice(0, 2), 16),
        g: parseInt(expanded.slice(2, 4), 16),
        b: parseInt(expanded.slice(4, 6), 16),
        a: 1,
      };
    }

    const match = normalized.match(/rgba?\(([^)]+)\)/);
    if (!match) {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return {
      r: parts[0] ?? 0,
      g: parts[1] ?? 0,
      b: parts[2] ?? 0,
      a: parts.length > 3 ? parts[3] : 1,
    };
  }

  function over(foreground, background) {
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
  }

  function backgroundOf(element) {
    const layers = [];
    let node = element;
    let overImage = Boolean(
      element.closest(
        ".zf-room, .zf-hero, .zf-product__media, .zf-pdp__gallery, .zf-craft__media, .zf-mega__tile-media, .zf-search-suggest__thumb",
      ),
    );

    while (node && node !== document.documentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage && style.backgroundImage !== "none") {
        overImage = true;
      }
      const color = parseColor(style.backgroundColor);
      if (color.a > 0) {
        layers.push(color);
      }
      node = node.parentElement;
    }

    let result = { r: 255, g: 255, b: 255, a: 1 };
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      result = over(layers[index], result);
    }

    return { ...result, overImage };
  }

  function relativeLuminance(color) {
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
  }

  function contrastRatio(foreground, background) {
    const first = relativeLuminance(foreground);
    const second = relativeLuminance(background);
    const lighter = Math.max(first, second);
    const darker = Math.min(first, second);
    return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
  }

  function sample(element) {
    const style = getComputedStyle(element);
    const background = backgroundOf(element);
    const textColor = over(parseColor(style.color), background);
    const ratio = contrastRatio(textColor, background);
    const rect = element.getBoundingClientRect();
    const lineHeight = Number.parseFloat(style.lineHeight) || 0;

    return {
      selector: element.className
        ? `${element.tagName.toLowerCase()}.${String(element.className)
            .trim()
            .split(/\s+/)
            .slice(0, 3)
            .join(".")}`
        : element.tagName.toLowerCase(),
      text: (element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
      color: style.color,
      background: `rgb(${Math.round(background.r)}, ${Math.round(
        background.g,
      )}, ${Math.round(background.b)})`,
      contrast: ratio,
      overImage: background.overImage,
      fontSize: Number.parseFloat(style.fontSize) || 0,
      fontWeight: style.fontWeight,
      fontFamily: style.fontFamily,
      letterSpacing: style.letterSpacing,
      textTransform: style.textTransform,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      lineCount:
        lineHeight > 0 && rect.height > 0
          ? Math.round(rect.height / lineHeight)
          : null,
    };
  }

  const visible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) !== 0 &&
      rect.width > 1 &&
      rect.height > 1
    );
  };

  const contrast = [];
  const seen = new Set();

  for (const selector of selectors) {
    let elements = [];
    try {
      elements = Array.from(document.querySelectorAll(selector));
    } catch {
      continue;
    }

    for (const element of elements.filter(visible).slice(0, 2)) {
      if (seen.has(element)) {
        continue;
      }
      seen.add(element);
      const entry = sample(element);
      entry.group = selector;
      contrast.push(entry);
    }
  }

  const uppercase = [];
  for (const element of Array.from(document.querySelectorAll("body *"))) {
    if (uppercase.length >= 400 || !visible(element)) {
      continue;
    }
    const style = getComputedStyle(element);
    if (style.textTransform !== "uppercase") {
      continue;
    }
    if (
      Array.from(element.children).some(
        (child) => (child.textContent || "").trim().length > 0,
      )
    ) {
      continue;
    }
    const text = (element.textContent || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 60) {
      continue;
    }
    const entry = sample(element);
    entry.group = element.className
      ? String(element.className).trim().split(/\s+/).slice(0, 2).join(".")
      : element.tagName.toLowerCase();
    uppercase.push(entry);
  }

  const serif = [];
  for (const element of Array.from(
    document.querySelectorAll("h1, h2, h3, h4, .zf-wordmark__top, .zf-room__name, .zf-signature__text, .zf-product__name, .zf-pdp__title, .zf-stat__value, .zf-catalog__title"),
  )) {
    if (!visible(element)) {
      continue;
    }
    const style = getComputedStyle(element);
    if (!/cormorant/i.test(style.fontFamily)) {
      continue;
    }
    const entry = sample(element);
    entry.tag = element.tagName.toLowerCase();
    serif.push(entry);
  }

  const serifLoaded = {};
  for (const weight of ["400", "500", "600"]) {
    serifLoaded[weight] = document.fonts.check(
      `${weight} 16px "Cormorant Garamond"`,
    );
  }

  const priceFonts = Array.from(
    document.querySelectorAll(
      ".zf-product__price strong, .zf-pdp__price strong, .zf-cart-item__price, .zf-cart-summary__total strong, .zf-order__summary strong",
    ),
  )
    .filter(visible)
    .slice(0, 6)
    .map((element) => {
      const style = getComputedStyle(element);
      return {
        text: (element.textContent || "").trim().slice(0, 30),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        fontVariantNumeric: style.fontVariantNumeric,
      };
    });

  const rooms = Array.from(document.querySelectorAll(".zf-room"))
    .filter(visible)
    .map((room) => {
      const name = room.querySelector(".zf-room__name");
      if (!name) {
        return null;
      }
      const nameStyle = getComputedStyle(name);
      const nameRect = name.getBoundingClientRect();
      const roomRect = room.getBoundingClientRect();
      const lineHeight = Number.parseFloat(nameStyle.lineHeight) || 0;
      return {
        text: (name.textContent || "").replace(/\s+/g, " ").trim(),
        fontSize: Number.parseFloat(nameStyle.fontSize) || 0,
        lineHeight,
        nameWidth: Math.round(nameRect.width),
        nameHeight: Math.round(nameRect.height),
        lines: lineHeight > 0 ? Math.round(nameRect.height / lineHeight) : null,
        tileWidth: Math.round(roomRect.width),
        tileHeight: Math.round(roomRect.height),
        wraps: nameRect.height > lineHeight * 1.4,
      };
    })
    .filter(Boolean);

  const interactiveSelector =
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
  const inlineTextLink = (element) =>
    element.tagName === "A" && Boolean(element.closest("p, label"));
  const smallTargets = Array.from(
    document.querySelectorAll(interactiveSelector),
  )
    .filter(visible)
    .filter((element) => !inlineTextLink(element))
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        text: (
          element.getAttribute("aria-label") ||
          element.textContent ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        className: String(element.className || "").slice(0, 80),
      };
    })
    .filter((target) => target.width < 44 || target.height < 44)
    .slice(0, 20);

  const images = Array.from(document.querySelectorAll("img"));
  const placeholders = Array.from(
    document.querySelectorAll(".zf-photo__placeholder"),
  ).filter(visible).length;

  const h1s = Array.from(document.querySelectorAll("h1"))
    .filter(visible)
    .map((element) => (element.textContent || "").replace(/\s+/g, " ").trim());

  const headingOrder = Array.from(
    document.querySelectorAll("h1, h2, h3, h4, h5, h6"),
  )
    .filter(visible)
    .slice(0, 40)
    .map((element) => ({
      level: Number(element.tagName.slice(1)),
      text: (element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
    }));

  const tokens = {};
  const root = document.querySelector(".zf");
  if (root) {
    const rootStyle = getComputedStyle(root);
    for (const name of [
      "--bg",
      "--bg-soft",
      "--bg-tint",
      "--ink",
      "--muted",
      "--line",
      "--brand",
      "--brand-deep",
      "--gold",
      "--gold-soft",
      "--footer-bg",
      "--footer-ink",
      "--footer-muted",
    ]) {
      tokens[name] = rootStyle.getPropertyValue(name).trim();
    }
  }

  function ratioText(variable, backgroundVariable) {
    const foreground = parseColor(tokens[variable]);
    const background = parseColor(tokens[backgroundVariable]);
    if (!tokens[variable] || !tokens[backgroundVariable]) {
      return null;
    }
    return {
      foreground: variable,
      background: backgroundVariable,
      ratio: contrastRatio(over(foreground, background), background),
    };
  }

  const tokenRatios = [
    ratioText("--ink", "--bg"),
    ratioText("--muted", "--bg"),
    ratioText("--muted", "--bg-soft"),
    ratioText("--brand", "--bg"),
    ratioText("--gold", "--bg"),
    ratioText("--gold-soft", "--bg-tint"),
    ratioText("--gold", "--bg-tint"),
    ratioText("--gold", "--footer-bg"),
    ratioText("--gold-soft", "--footer-bg"),
    ratioText("--footer-ink", "--footer-bg"),
    ratioText("--footer-muted", "--footer-bg"),
  ].filter(Boolean);

  const overflowOffenders =
    document.documentElement.scrollWidth <= window.innerWidth + 1
      ? []
      : Array.from(document.querySelectorAll("body *"))
          .map((element) => ({ element, rect: element.getBoundingClientRect() }))
          .filter(
            ({ element, rect }) =>
              visible(element) &&
              (rect.right > window.innerWidth + 1 || rect.left < -1),
          )
          .slice(0, 6)
          .map(({ element, rect }) => ({
            className: String(element.className || "").slice(0, 80),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
          }));

  return {
    tokens,
    tokenRatios,
    contrast,
    uppercase,
    serif,
    serifLoaded,
    priceFonts,
    rooms,
    smallTargets,
    images: {
      count: images.length,
      missingAlt: images.filter((image) => image.alt === null).length,
      broken: images.filter(
        (image) => image.complete && image.naturalWidth === 0,
      ).length,
      emptyAlt: images.filter((image) => image.alt === "").length,
    },
    placeholders,
    h1s,
    headingOrder,
    layout: {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      hasHorizontalOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      overflowOffenders,
    },
    interactiveCount: Array.from(
      document.querySelectorAll(interactiveSelector),
    ).filter(visible).length,
  };
}

async function settle(page) {
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(450);
}

async function capturePage({
  context,
  route,
  key,
  width,
  theme,
  selectors,
  waitFor,
  delay = 0,
}) {
  const page = await context.newPage();
  try {
    await page.goto(`${BASE_URL}${route}`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page
      .locator("header, main, footer, h1")
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => undefined);
    if (waitFor) {
      await page
        .locator(waitFor)
        .first()
        .waitFor({ timeout: 20000 })
        .catch(() => undefined);
    }
    await settle(page);
    if (delay > 0) {
      await page.waitForTimeout(delay);
    }
    await page
      .addStyleTag({
        content: "nextjs-portal { display: none !important; }",
      })
      .catch(() => undefined);
    await page.waitForTimeout(120);

    const baseName = `${key}-${width}-${theme}`;
    const foldPath = path.join(OUT_DIR, `${baseName}-fold.png`);
    const fullPath = path.join(OUT_DIR, `${baseName}-full.png`);

    await page.screenshot({ path: foldPath, fullPage: false });
    await page.screenshot({ path: fullPath, fullPage: true });

    const measurements = await page.evaluate(measurePageInBrowser, {
      selectors,
    });

    return {
      key,
      route,
      width,
      theme,
      screenshots: {
        fold: path.relative(REPO_ROOT, foldPath).replace(/\\/g, "/"),
        full: path.relative(REPO_ROOT, fullPath).replace(/\\/g, "/"),
      },
      measurements,
    };
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function warmUpRoute(context, route, selector, timeoutMs = 90000) {
  const page = await context.newPage();
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await page.goto(`${BASE_URL}${route}`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await settle(page);
      if ((await page.locator(selector).count()) > 0) {
        return true;
      }
      await sleep(2500);
    }
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function signInCustomer(context) {
  const page = await context.newPage();
  try {
    await page.goto(`${BASE_URL}/account`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const result = await page.evaluate(async (phone) => {
      const start = await fetch("/api/auth/phone-start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const startBody = await start.json().catch(() => ({}));
      const verify = await fetch("/api/auth/phone-verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, code: "123456" }),
      });
      const verifyBody = await verify.json().catch(() => ({}));
      return {
        startStatus: start.status,
        verifyStatus: verify.status,
        startBody,
        customer: verifyBody.customer ?? null,
      };
    }, "+14155550123");
    return result;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function setStoreOpen(token, open) {
  await adminJson(token, "PATCH", "/admin/settings", { store_open: open });
}

function summariseFrames(samples) {
  const deltas = samples
    .slice(1)
    .map((value, index) => value - samples[index])
    .filter((value) => value > 0 && value < 2000);

  if (deltas.length === 0) {
    return {
      frames: 0,
      averageFps: null,
      p95FrameMs: null,
      maxFrameMs: null,
      droppedFrames: 0,
      longFrames: 0,
    };
  }

  const sorted = [...deltas].sort((left, right) => left - right);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1];
  const total = deltas.reduce((sum, value) => sum + value, 0);

  return {
    frames: deltas.length,
    averageFps: Math.round((deltas.length / (total / 1000)) * 10) / 10,
    p95FrameMs: Math.round(p95 * 10) / 10,
    maxFrameMs: Math.round(Math.max(...deltas) * 10) / 10,
    droppedFrames: deltas.filter((value) => value > 33.4).length,
    longFrames: deltas.filter((value) => value > 50).length,
  };
}

async function measureMotion({ browser, route, key, touch, mode }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: touch,
    hasTouch: touch,
  });

  try {
    await context.addInitScript(() => {
      window.__motionMonitor = { frames: [], longtasks: [] };
      let frame = 0;
      function loop(time) {
        window.__motionMonitor.frames.push(time);
        frame = window.requestAnimationFrame(loop);
      }
      frame = window.requestAnimationFrame(loop);
      window.__motionMonitor.frameHandle = frame;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__motionMonitor.longtasks.push({
              start: entry.startTime,
              duration: entry.duration,
            });
          }
        }).observe({ type: "longtask", buffered: true });
      } catch {
        // Long task observer is optional.
      }
    });

    const page = await context.newPage();
    await page.emulateMedia({
      reducedMotion: mode === "off" ? "reduce" : "no-preference",
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    const startedAt = Date.now();
    await page.goto(`${BASE_URL}${route}`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await page
      .locator("main")
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => undefined);
    await settle(page);

    const profile = await page.evaluate(() => ({
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      reduceMotion: window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches,
      maxTouchPoints: navigator.maxTouchPoints,
      htmlClasses: document.documentElement.className,
    }));

    await page.evaluate(() => {
      window.__motionMonitor.frames = [];
      window.__motionMonitor.longtasks = [];
      window.__motionMonitor.start = performance.now();
    });

    const distance = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    const steps = 90;
    const step = Math.max(80, Math.ceil(distance / steps));

    await page.mouse.move(195, 500);

    for (let index = 0; index < steps; index += 1) {
      await page.mouse.wheel(0, step);
      await page.waitForTimeout(18);
    }

    await page.waitForTimeout(500);

    const raw = await page.evaluate(() => {
      const end = performance.now();
      return {
        frames: window.__motionMonitor.frames.slice(),
        longtasks: window.__motionMonitor.longtasks.slice(),
        start: window.__motionMonitor.start,
        end,
        scrollY: window.scrollY,
        documentHeight: document.documentElement.scrollHeight,
        heroTransform:
          getComputedStyle(
            document.querySelector(".zf-hero__media") ?? document.body,
          ).transform,
        lanisActive:
          document.documentElement.classList.contains("lenis") ||
          document.documentElement.classList.contains("lenis-smooth"),
      };
    });

    const longTaskTotal = raw.longtasks.reduce(
      (sum, entry) => sum + entry.duration,
      0,
    );
    const totalBlockingTime = raw.longtasks.reduce(
      (sum, entry) => sum + Math.max(0, entry.duration - 50),
      0,
    );

    return {
      key,
      route,
      touch,
      mode,
      durationMs: Date.now() - startedAt,
      profile,
      frame: summariseFrames(raw.frames),
      longTasks: {
        count: raw.longtasks.length,
        totalMs: Math.round(longTaskTotal),
        totalBlockingTimeMs: Math.round(totalBlockingTime),
        longestMs: raw.longtasks.length
          ? Math.round(
              Math.max(...raw.longtasks.map((entry) => entry.duration)),
            )
          : 0,
      },
      scrolledTo: Math.round(raw.scrollY),
      documentHeight: raw.documentHeight,
      heroTransform: raw.heroTransform,
      lenisClassActive: raw.lanisActive,
    };
  } finally {
    await context.close().catch(() => undefined);
  }
}

function aggregateUppercase(entries) {
  const groups = new Map();

  for (const entry of entries) {
    const key = entry.selector;
    if (!groups.has(key)) {
      groups.set(key, {
        group: key,
        count: 0,
        fontSizes: [],
        letterSpacings: [],
        contrasts: [],
        samples: new Set(),
        pages: new Set(),
      });
    }
    const bucket = groups.get(key);
    bucket.count += 1;
    bucket.fontSizes.push(entry.fontSize);
    const tracking = Number.parseFloat(entry.letterSpacing);
    if (Number.isFinite(tracking)) {
      bucket.letterSpacings.push(tracking);
    }
    bucket.contrasts.push(entry.contrast);
    if (entry.text) {
      bucket.samples.add(entry.text.slice(0, 40));
    }
    if (entry._pageKey) {
      bucket.pages.add(entry._pageKey);
    }
  }

  return Array.from(groups.values())
    .map((bucket) => {
      const median = (values) => {
        if (values.length === 0) {
          return null;
        }
        const sorted = [...values].sort((left, right) => left - right);
        return sorted[Math.floor(sorted.length / 2)];
      };
      return {
        group: bucket.group,
        count: bucket.count,
        pages: Array.from(bucket.pages),
        fontSizeMedian: median(bucket.fontSizes),
        fontSizeMin: bucket.fontSizes.length
          ? Math.min(...bucket.fontSizes)
          : null,
        trackingMedianPx: median(bucket.letterSpacings),
        contrastMin: bucket.contrasts.length
          ? Math.min(...bucket.contrasts)
          : null,
        contrastMedian: median(bucket.contrasts),
        samples: Array.from(bucket.samples).slice(0, 4),
      };
    })
    .sort((left, right) => right.count - left.count);
}

function aggregateSerif(entries) {
  const groups = new Map();

  for (const entry of entries) {
    const key = `${entry.tag}:${Math.round(entry.fontSize)}px:${entry.fontWeight}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        tag: entry.tag,
        fontSize: entry.fontSize,
        fontWeight: entry.fontWeight,
        count: 0,
        wraps: 0,
        contrasts: [],
        samples: new Set(),
        pages: new Set(),
      });
    }
    const bucket = groups.get(key);
    bucket.count += 1;
    if (entry.lineCount && entry.lineCount > 1) {
      bucket.wraps += 1;
    }
    bucket.contrasts.push(entry.contrast);
    if (entry.text) {
      bucket.samples.add(entry.text.slice(0, 46));
    }
    if (entry._pageKey) {
      bucket.pages.add(entry._pageKey);
    }
  }

  return Array.from(groups.values())
    .map((bucket) => {
      const sorted = [...bucket.contrasts].sort((left, right) => left - right);
      return {
        key: bucket.key,
        tag: bucket.tag,
        fontSize: bucket.fontSize,
        fontWeight: bucket.fontWeight,
        count: bucket.count,
        wrappingOccurrences: bucket.wraps,
        pages: Array.from(bucket.pages),
        contrastMin: sorted.length ? sorted[0] : null,
        contrastMedian: sorted.length
          ? sorted[Math.floor(sorted.length / 2)]
          : null,
        samples: Array.from(bucket.samples).slice(0, 5),
      };
    })
    .sort((left, right) => left.fontSize - right.fontSize);
}

const CONTRAST_SELECTORS = [
  ".zf-lede",
  ".zf-pdp__lede",
  ".zf-catalog__description",
  ".zf-trust__copy",
  ".zf-room__count",
  ".zf-product__meta",
  ".zf-product__name",
  ".zf-product__price strong",
  ".zf-product__price s",
  ".zf-pdp__save",
  ".zf-stock",
  ".zf-pdp__stock-note",
  ".zf-specs__row dt",
  ".zf-specs__row dd",
  ".zf-accordion__summary",
  ".zf-faq__question",
  ".zf-faq__answer-inner p",
  ".zf-info-card__title",
  ".zf-info-card__body",
  ".zf-stat__label",
  ".zf-stat__value",
  ".zf-eyebrow",
  ".zf-btn",
  ".zf-nav__link",
  ".zf-hero__sub",
  ".zf-hero__eyebrow",
  ".zf-breadcrumb a",
  ".zf-breadcrumb li[aria-current]",
  ".zf-catalog__count",
  ".zf-subcategory-chip",
  ".zf-cart-item__price",
  ".zf-cart-summary__rows",
  ".zf-cart-summary__total",
  ".zf-form__label",
  ".zf-input",
  ".zf-checkout__summary",
  ".zf-account__order-number",
  ".zf-announce",
];

async function main() {
  const serverCheck = await fetch(BASE_URL, {
    redirect: "manual",
  }).catch(() => null);

  if (!serverCheck) {
    console.error(`Dev server is not reachable at ${BASE_URL}.`);
    process.exitCode = 2;
    return;
  }

  const token = process.env.ADMIN_SESSION_TOKEN || mintDevSession();

  if (!token) {
    console.error("Could not mint a dev admin session.");
    process.exitCode = 2;
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });

  log(`screenshots and data will be written to ${OUT_DIR}`);

  let catalog = null;
  let originalStoreOpen = true;
  const browser = await chromium.launch();

  try {
    catalog = await createCatalog(token);
    log(`created catalog ${catalog.category.slug}`);

    const categoryRoute = `/c/${catalog.category.slug}`;
    const productRoute = `/p/${catalog.products[0].slug}`;
    const searchRoute = `/search?q=Review`;

    const warmContext = await browser.newContext({
      viewport: { width: 390, height: HEIGHT },
      reducedMotion: "reduce",
    });

    try {
      const homeReady = await warmUpRoute(
        warmContext,
        "/",
        ".zf-product",
        120000,
      );
      log(`home ready: ${homeReady}`);
      const categoryReady = await warmUpRoute(
        warmContext,
        categoryRoute,
        ".zf-product",
        120000,
      );
      log(`category ready: ${categoryReady}`);
    } finally {
      await warmContext.close().catch(() => undefined);
    }

    const loginContext = await browser.newContext({
      viewport: { width: 1280, height: HEIGHT },
    });
    let login = null;
    let sessionCookies = [];
    try {
      login = await signInCustomer(loginContext);
      sessionCookies = await loginContext.cookies();
      log(
        `customer sign-in start=${login.startStatus} verify=${login.verifyStatus}`,
      );
    } finally {
      await loginContext.close().catch(() => undefined);
    }

    const signedIn =
      login?.verifyStatus === 200 &&
      sessionCookies.some((cookie) => cookie.name === "zf_session");

    const routes = [
      { key: "home", route: "/", waitFor: ".zf-product" },
      { key: "category", route: categoryRoute, waitFor: ".zf-product" },
      { key: "product", route: productRoute, waitFor: ".zf-pdp__info" },
      { key: "search", route: searchRoute, waitFor: ".zf-product" },
      { key: "cart", route: "/cart", waitFor: ".zf-cart-item", delay: 1200 },
      { key: "checkout", route: "/checkout", waitFor: ".zf-checkout", delay: 1500 },
      {
        key: "account",
        route: "/account",
        requiresSession: true,
        waitFor: ".zf-account",
      },
    ];

    const cartItem = {
      productId: catalog.products[0].id,
      slug: catalog.products[0].slug,
      name: catalog.products[0].name,
      price_cents:
        catalog.products[0].sale_price_cents ??
        catalog.products[0].price_cents,
      image_url: null,
      quantity: 1,
    };

    const pages = [];

    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const context = await browser.newContext({
          viewport: { width, height: HEIGHT },
          reducedMotion: "reduce",
        });
        await context.addInitScript(
          ({ themeName, cart }) => {
            try {
              window.localStorage.setItem("zf-theme", themeName);
              window.localStorage.setItem("zf-cart", JSON.stringify(cart));
            } catch {
              // Storage can be unavailable in private browsing modes.
            }
          },
          { themeName: theme, cart: [cartItem] },
        );

        if (signedIn) {
          await context.addCookies(sessionCookies).catch(() => undefined);
        }

        try {
          for (const entry of routes) {
            if (entry.requiresSession && !signedIn) {
              continue;
            }
            log(`capture ${entry.key} ${width} ${theme}`);
            const pageResult = await capturePage({
              context,
              route: entry.route,
              key: entry.key,
              width,
              theme,
              selectors: CONTRAST_SELECTORS,
              waitFor: entry.waitFor,
              delay: entry.delay ?? 0,
            });
            pageResult.measurements.uppercase = pageResult.measurements.uppercase.map(
              (item) => ({ ...item, _pageKey: entry.key }),
            );
            pageResult.measurements.serif = pageResult.measurements.serif.map(
              (item) => ({ ...item, _pageKey: entry.key }),
            );
            pages.push(pageResult);
          }
        } finally {
          await context.close().catch(() => undefined);
        }
      }
    }

    const settingsResponse = await fetch(
      `${API_URL}/api/public/settings`,
      { cache: "no-store" },
    ).catch(() => null);
    const settings = settingsResponse
      ? await settingsResponse.json().catch(() => null)
      : null;
    originalStoreOpen = settings?.store_open ?? true;

    if (originalStoreOpen) {
      await setStoreOpen(token, false);
      log("store closed for the coming soon capture");
      await sleep(6500);

      for (const theme of THEMES) {
        for (const width of WIDTHS) {
          const context = await browser.newContext({
            viewport: { width, height: HEIGHT },
            reducedMotion: "reduce",
          });
          await context.addInitScript(
            ({ themeName }) => {
              try {
                window.localStorage.setItem("zf-theme", themeName);
              } catch {
                // Ignore unavailable storage.
              }
            },
            { themeName: theme },
          );
          try {
            const warm = await context.newPage();
            let ready = false;
            for (let attempt = 0; attempt < 24 && !ready; attempt += 1) {
              await warm.goto(`${BASE_URL}/`, {
                waitUntil: "domcontentloaded",
                timeout: 45000,
              });
              await settle(warm);
              ready = await warm.evaluate(
                () =>
                  /coming soon/i.test(document.body.innerText) &&
                  !document.querySelector(".zf-nav"),
              );
              if (!ready) {
                await sleep(2500);
              }
            }
            await warm.close().catch(() => undefined);

            if (!ready) {
              log(`coming soon ${width} ${theme} did not render; skipped`);
              continue;
            }

            const pageResult = await capturePage({
              context,
              route: "/",
              key: "coming-soon",
              width,
              theme,
              selectors: [".text-stone-400", ".text-stone-600", "h1", "a"],
              waitFor: "h1",
            });
            pageResult.measurements.uppercase = [];
            pageResult.measurements.serif = [];
            pages.push(pageResult);
          } finally {
            await context.close().catch(() => undefined);
          }
        }
      }

      await setStoreOpen(token, true);
      log("store reopened");
    }

    const motion = [];
    for (const routeConfig of [
      { key: "home", route: "/" },
      { key: "category", route: categoryRoute },
    ]) {
      for (const scenario of [
        { touch: true, mode: "on" },
        { touch: true, mode: "off" },
        { touch: false, mode: "on" },
        { touch: false, mode: "off" },
      ]) {
        log(
          `motion ${routeConfig.key} touch=${scenario.touch} mode=${scenario.mode}`,
        );
        try {
          motion.push(
            await measureMotion({
              browser,
              route: routeConfig.route,
              key: routeConfig.key,
              touch: scenario.touch,
              mode: scenario.mode,
            }),
          );
        } catch (error) {
          motion.push({
            key: routeConfig.key,
            route: routeConfig.route,
            ...scenario,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    const uppercase = aggregateUppercase(
      pages.flatMap((page) => page.measurements.uppercase),
    );
    const serif = aggregateSerif(
      pages.flatMap((page) => page.measurements.serif),
    );

    const rooms = pages
      .filter((page) => page.key === "home")
      .map((page) => ({
        width: page.width,
        theme: page.theme,
        rooms: page.measurements.rooms,
      }));

    const result = {
      generatedAt: new Date().toISOString(),
      baseUrl: BASE_URL,
      apiUrl: API_URL,
      widths: WIDTHS,
      themes: THEMES,
      outputDir: path.relative(REPO_ROOT, OUT_DIR).replace(/\\/g, "/"),
      signedInCustomer: signedIn,
      catalog: {
        suffix: catalog.suffix,
        categorySlug: catalog.category.slug,
        productSlugs: catalog.products.map((product) => product.slug),
      },
      pages,
      uppercase,
      serif,
      rooms,
      motion,
      notes: [
        "Screenshots are captured with prefers-reduced-motion: reduce so entry animations are settled and full content is visible.",
        "Lenis is disabled by the app on coarse pointers and touch devices, so on real phones only parallax and reveal motion run.",
        "Contrast over photographic backgrounds is approximated against the nearest opaque background colour, not the image pixels.",
      ],
    };

    writeFileSync(JSON_PATH, JSON.stringify(result, null, 2));
    console.log(
      `Design review data written: ${path.relative(REPO_ROOT, JSON_PATH)}`,
    );
  } finally {
    if (originalStoreOpen) {
      await setStoreOpen(token, true).catch(() => undefined);
    }
    await catalog?.cleanup();
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
