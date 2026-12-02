import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import {
  REPO_ROOT,
  createThrowawayCatalog,
  mintDevSession,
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
const WIDTHS = [320, 360, 390, 430, 768, 1280];
const HEIGHT = 900;

const failures = [];

function fail(message) {
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function pass(message) {
  console.log(`PASS ${message}`);
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 90_000, intervalMs = 3_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await predicate()) {
      return true;
    }

    await sleep(intervalMs);
  }

  return false;
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, { cache: "no-store" });
    const data = await response.json().catch(() => null);

    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: null, data: null };
  }
}

async function firstOnSaleProduct() {
  const result = await fetchJson(
    `${API_URL}/api/public/products?on_sale=true&in_stock=true&page_size=1`,
  );

  return result.ok ? result.data?.items?.[0] ?? null : null;
}

async function gotoWithRetry(page, route) {
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(`${BASE_URL}${route}`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      return;
    } catch (error) {
      lastError = error;

      if (attempt < 3) {
        await sleep(1_000);
      }
    }
  }

  throw lastError;
}

async function warmUpPage(page, route, selector) {
  return waitFor(async () => {
    try {
      await gotoWithRetry(page, route);
      await page.evaluate(() => document.fonts?.ready);
      await page.waitForTimeout(300);

      return (await page.locator(selector).count()) > 0;
    } catch {
      return false;
    }
  });
}

async function measurePage(page, containerSelectors, groupSelectors) {
  return page.evaluate(
    ({ containerSelectors, groupSelectors }) => {
      const visible = (element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();

        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) !== 0 &&
          style.position !== "fixed" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const pathOf = (element) => {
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
          } else if (current.classList?.length) {
            part += `.${Array.from(current.classList).slice(0, 3).join(".")}`;
          }

          parts.unshift(part);
          current = current.parentElement;
        }

        return parts.join(" > ");
      };
      const containers = [];
      const seen = new Set();

      for (const selector of containerSelectors) {
        for (const element of document.querySelectorAll(selector)) {
          if (!seen.has(element) && visible(element)) {
            seen.add(element);
            containers.push(element);
          }
        }
      }

      const overflow = [];
      const clipped = [];

      for (const container of containers) {
        const box = container.getBoundingClientRect();

        for (const child of container.querySelectorAll("*")) {
          if (!visible(child) || child.closest(".zf-sr-only")) {
            continue;
          }

          const rect = child.getBoundingClientRect();

          if (
            rect.right > box.right + 1 ||
            rect.left < box.left - 1
          ) {
            overflow.push({
              container: pathOf(container),
              child: pathOf(child),
              leftOver:
                rect.left < box.left - 1
                  ? Math.round((box.left - rect.left) * 10) / 10
                  : 0,
              rightOver:
                rect.right > box.right + 1
                  ? Math.round((rect.right - box.right) * 10) / 10
                  : 0,
              text: (child.textContent || "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 80),
            });
          }
        }

        const textElements = [
          container,
          ...container.querySelectorAll("*"),
        ].filter(
          (element) =>
            visible(element) &&
            element !== container &&
            !element.closest(".zf-sr-only") &&
            element.clientWidth > 0 &&
            element.scrollWidth > element.clientWidth + 1 &&
            Array.from(element.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                node.textContent.trim().length > 0,
            ),
        );

        for (const element of textElements) {
          clipped.push({
            container: pathOf(container),
            element: pathOf(element),
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            text: (element.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 80),
          });
        }
      }

      const overlaps = [];

      for (const selector of groupSelectors) {
        const groups = Array.from(document.querySelectorAll(selector)).filter(
          visible,
        );

        for (const group of groups) {
          const siblings = Array.from(group.children).filter(visible);

          for (let index = 0; index < siblings.length; index += 1) {
            for (
              let other = index + 1;
              other < siblings.length;
              other += 1
            ) {
              const a = siblings[index].getBoundingClientRect();
              const b = siblings[other].getBoundingClientRect();
              const overlapWidth =
                Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const overlapHeight =
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

              if (overlapWidth > 1 && overlapHeight > 1) {
                overlaps.push({
                  group: pathOf(group),
                  a: pathOf(siblings[index]),
                  b: pathOf(siblings[other]),
                  width: Math.round(overlapWidth * 10) / 10,
                  height: Math.round(overlapHeight * 10) / 10,
                });
              }
            }
          }
        }
      }

      return {
        containers: containers.length,
        overflow: overflow.slice(0, 20),
        clipped: clipped.slice(0, 20),
        overlaps: overlaps.slice(0, 20),
      };
    },
    { containerSelectors, groupSelectors },
  );
}

async function checkRoute({
  context,
  route,
  label,
  width,
  containerSelectors,
  groupSelectors,
  waitForSelector,
  waitForSelectorTimeout = 20000,
}) {
  const page = await context.newPage();
  const routeFailures = failures.length;

  try {
    await page.setViewportSize({ width, height: HEIGHT });
    await gotoWithRetry(page, route);

    if (waitForSelector) {
      await page
        .locator(waitForSelector)
        .first()
        .waitFor({ timeout: waitForSelectorTimeout })
        .catch(() => undefined);
    }

    await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
    await page.waitForTimeout(500);

    const result = await measurePage(
      page,
      containerSelectors,
      groupSelectors,
    );

    if (result.overflow.length > 0) {
      fail(
        `${label} ${route} at ${width}: child overflow ${JSON.stringify(result.overflow)}`,
      );
    }

    if (result.clipped.length > 0) {
      fail(
        `${label} ${route} at ${width}: clipped text ${JSON.stringify(result.clipped)}`,
      );
    }

    if (result.overlaps.length > 0) {
      fail(
        `${label} ${route} at ${width}: sibling overlap ${JSON.stringify(result.overlaps)}`,
      );
    }

    if (failures.length === routeFailures) {
      pass(
        `${label} ${route} at ${width} (${result.containers} containers)`,
      );
    }
  } catch (error) {
    fail(
      `${label} ${route} at ${width}: ${
        error instanceof Error ? error.message : error
      }`,
    );
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function checkDesignBatch1({ context, width, routes }) {
  if (width !== 390 && width !== 1280) {
    return;
  }

  const pagesToCheck = [
    {
      key: "home",
      route: "/",
      waitFor: ".zf-room, .zf-product",
      assertHero: true,
      assertLabels: true,
    },
    {
      key: "category",
      route: routes.category,
      waitFor: ".zf-product-grid .zf-product",
      assertGap: true,
    },
    {
      key: "product",
      route: routes.product,
      waitFor: ".zf-pdp__info",
      assertGap: true,
      assertLabels: true,
      assertGold: true,
    },
    {
      key: "search",
      route: routes.search,
      waitFor: ".zf-product-grid .zf-product",
      assertGap: true,
    },
    {
      key: "cart",
      route: "/cart",
      waitFor: ".zf-cart-item",
      assertGap: true,
      assertLabels: true,
    },
    {
      key: "checkout",
      route: "/checkout",
      waitFor: ".zf-checkout",
      assertGap: true,
    },
    {
      key: "account",
      route: "/account",
      waitFor: ".zf-account",
      assertGap: true,
    },
  ];

  for (const entry of pagesToCheck) {
    const page = await context.newPage();

    try {
      await page.setViewportSize({ width, height: HEIGHT });
      await gotoWithRetry(page, entry.route);
      await page
        .locator("header.zf-nav")
        .first()
        .waitFor({ timeout: 20000 })
        .catch(() => undefined);

      if (entry.waitFor) {
        await page
          .locator(entry.waitFor)
          .first()
          .waitFor({ timeout: 20000 })
          .catch(() => undefined);
      }

      await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
      await page.waitForTimeout(400);

      const result = await page.evaluate(() => {
        const parseColor = (value) => {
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

          const hex = value.trim().replace("#", "");
          const expanded =
            hex.length === 3
              ? hex
                  .split("")
                  .map((part) => part + part)
                  .join("")
              : hex;
          if (/^[0-9a-f]{6}$/i.test(expanded)) {
            return {
              r: parseInt(expanded.slice(0, 2), 16),
              g: parseInt(expanded.slice(2, 4), 16),
              b: parseInt(expanded.slice(4, 6), 16),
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
          return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
        };

        const backgroundOf = (element) => {
          let node = element;
          const layers = [];
          while (node && node !== document.documentElement) {
            const style = getComputedStyle(node);
            const color = parseColor(style.backgroundColor);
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

        const header = document.querySelector("header.zf-nav");
        const headerBottom = header
          ? header.getBoundingClientRect().bottom
          : 0;
        const section = document.querySelector("main#main > section");
        const hero = document.querySelector(".zf-hero");
        const root = document.querySelector(".zf");
        const rootStyle = root ? getComputedStyle(root) : null;
        const goldTextValue = rootStyle
          ? rootStyle.getPropertyValue("--gold-text").trim()
          : "";
        const goldValue = rootStyle
          ? rootStyle.getPropertyValue("--gold").trim()
          : "";
        const goldText = parseColor(goldTextValue) ?? parseColor(goldValue);
        const bg = rootStyle
          ? parseColor(rootStyle.getPropertyValue("--bg").trim())
          : null;
        const bgSoft = rootStyle
          ? parseColor(rootStyle.getPropertyValue("--bg-soft").trim())
          : null;
        const bgTint = rootStyle
          ? parseColor(rootStyle.getPropertyValue("--bg-tint").trim())
          : null;

        const saleElement = document.querySelector(
          ".zf-pdp__price--sale strong",
        );
        let sale = null;
        if (saleElement) {
          const style = getComputedStyle(saleElement);
          const background = backgroundOf(saleElement);
          const foreground = over(parseColor(style.color), background);
          sale = {
            text: (saleElement.textContent || "").trim(),
            ratio: contrast(foreground, background),
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
          };
        }

        const rooms = Array.from(
          document.querySelectorAll(".zf-room__name"),
        )
          .filter(visible)
          .map((name) => {
            const style = getComputedStyle(name);
            const rect = name.getBoundingClientRect();
            const lineHeight = parseFloat(style.lineHeight) || 0;
            return {
              text: (name.textContent || "").replace(/\s+/g, " ").trim(),
              lines: lineHeight ? Math.round(rect.height / lineHeight) : null,
              clipped: name.scrollWidth > name.clientWidth + 1,
            };
          });
        const dining =
          rooms.find((room) =>
            room.text.toLowerCase().startsWith("dining"),
          ) ?? null;

        const smallLabels = [];
        for (const element of Array.from(
          document.querySelectorAll("body *"),
        )) {
          if (!visible(element)) {
            continue;
          }
          const style = getComputedStyle(element);
          if (style.textTransform !== "uppercase") {
            continue;
          }
          const fontSize = parseFloat(style.fontSize) || 0;
          if (fontSize >= 10) {
            continue;
          }
          const text = (element.textContent || "")
            .replace(/\s+/g, " ")
            .trim();
          if (!text) {
            continue;
          }
          smallLabels.push({
            selector: String(element.className || element.tagName).slice(
              0,
              80,
            ),
            fontSize,
            letterSpacing: style.letterSpacing,
            text: text.slice(0, 40),
          });
          if (smallLabels.length >= 10) {
            break;
          }
        }

        return {
          headerHeight: Math.round(headerBottom),
          gap: section
            ? Math.round(section.getBoundingClientRect().top - headerBottom)
            : null,
          heroGap: hero
            ? Math.round(hero.getBoundingClientRect().top - headerBottom)
            : null,
          scrollPaddingTop: getComputedStyle(document.documentElement)
            .scrollPaddingTop,
          goldTextRatio: goldText
            ? {
                onBg: bg ? contrast(goldText, bg) : null,
                onSoft: bgSoft ? contrast(goldText, bgSoft) : null,
                onTint: bgTint ? contrast(goldText, bgTint) : null,
              }
            : null,
          sale,
          dining,
          clippedRooms: rooms.filter((room) => room.clipped).length,
          smallLabels,
        };
      });

      if (entry.assertGap) {
        if (result.gap === null) {
          warn(
            `design batch1 ${entry.key} ${entry.route} at ${width}: no section found for gap check`,
          );
        } else if (result.gap > 8) {
          fail(
            `design batch1 ${entry.key} ${entry.route} at ${width}: ${result.gap}px dead gap under the header`,
          );
        } else {
          pass(
            `design batch1 ${entry.key} ${entry.route} at ${width}: header gap ${result.gap}px`,
          );
        }
      }

      if (entry.assertHero) {
        if (result.heroGap === null) {
          warn(
            `design batch1 home at ${width}: no hero found for gap check`,
          );
        } else if (Math.abs(result.heroGap) > 2) {
          fail(
            `design batch1 home at ${width}: hero is ${result.heroGap}px from the header (expected 0)`,
          );
        } else {
          pass(
            `design batch1 home at ${width}: hero gap ${result.heroGap}px`,
          );
        }

        const padding = Number.parseFloat(result.scrollPaddingTop) || 0;
        if (padding + 2 < result.headerHeight) {
          fail(
            `design batch1 home at ${width}: scroll-padding-top ${result.scrollPaddingTop} is smaller than header ${result.headerHeight}px`,
          );
        } else {
          pass(
            `design batch1 home at ${width}: scroll-padding-top ${result.scrollPaddingTop}`,
          );
        }
      }

      if (entry.key === "home") {
        if (!result.dining) {
          warn(
            `design batch1 home at ${width}: no Dining Room tile found, line check skipped`,
          );
        } else if (result.dining.lines !== 1) {
          fail(
            `design batch1 home at ${width}: Dining Room is ${result.dining.lines} lines`,
          );
        } else {
          pass(`design batch1 home at ${width}: Dining Room is one line`);
        }

        if (result.clippedRooms > 0) {
          fail(
            `design batch1 home at ${width}: ${result.clippedRooms} room name(s) clipped`,
          );
        } else {
          pass(`design batch1 home at ${width}: room names not clipped`);
        }
      }

      if (entry.assertLabels) {
        if (result.smallLabels.length > 0) {
          fail(
            `design batch1 ${entry.key} at ${width}: uppercase labels under 10px ${JSON.stringify(result.smallLabels)}`,
          );
        } else {
          pass(
            `design batch1 ${entry.key} at ${width}: no uppercase labels under 10px`,
          );
        }
      }

      if (entry.assertGold) {
        const ratios = result.goldTextRatio;
        if (!ratios) {
          fail(
            `design batch1 product at ${width}: --gold-text token is missing`,
          );
        } else {
          const minimum = Math.min(
            ratios.onBg ?? 0,
            ratios.onSoft ?? 0,
            ratios.onTint ?? 0,
          );
          if (minimum < 4.5) {
            fail(
              `design batch1 product at ${width}: gold text contrast ${JSON.stringify(ratios)} is below 4.5`,
            );
          } else {
            pass(
              `design batch1 product at ${width}: gold text contrast ${JSON.stringify(ratios)}`,
            );
          }
        }

        if (result.sale) {
          if (result.sale.ratio < 4.5) {
            fail(
              `design batch1 product at ${width}: sale price contrast ${result.sale.ratio} (${result.sale.fontSize}/${result.sale.fontWeight})`,
            );
          } else {
            pass(
              `design batch1 product at ${width}: sale price contrast ${result.sale.ratio} (${result.sale.fontSize}/${result.sale.fontWeight})`,
            );
          }
        } else {
          warn(
            `design batch1 product at ${width}: no sale price element found`,
          );
        }
      }
    } catch (error) {
      fail(
        `design batch1 ${entry.key} ${entry.route} at ${width}: ${
          error instanceof Error ? error.message : error
        }`,
      );
    } finally {
      await page.close().catch(() => undefined);
    }
  }
}

async function main() {
  const token = process.env.ADMIN_SESSION_TOKEN || mintDevSession();

  if (!token) {
    console.error(
      "Could not mint a dev admin session. Run this check through pnpm check:e2e.",
    );
    process.exitCode = 1;
    return;
  }

  let saleProduct = await firstOnSaleProduct();
  let catalog = null;

  try {
    if (!saleProduct) {
      catalog = await createThrowawayCatalog(BASE_URL, token, {
        prefix: "containment",
        salePriceCents: 800,
      });
      saleProduct = catalog.product;

      const productReady = await waitFor(
        async () => {
          const detail = await fetchJson(
            `${API_URL}/api/public/products/${saleProduct.slug}`,
          );
          const category = await fetchJson(
            `${API_URL}/api/public/products?category=${catalog.category.slug}&page_size=1`,
          );
          return detail.ok && (category.data?.total ?? 0) > 0;
        },
        90_000,
        2_000,
      );

      if (!productReady) {
        fail("the throwaway sale product did not become public within 90s");
      }
    }

    if (!saleProduct?.slug) {
      fail("no product is available for the containment check");
      return;
    }

    const categorySlug =
      saleProduct.category_slug ?? catalog?.category?.slug ?? null;

    if (!categorySlug) {
      fail("the sale product has no category for the category-page check");
      return;
    }

    const searchTerm =
      String(saleProduct.name ?? "")
        .split(/[^A-Za-z0-9]+/)
        .filter((part) => part.length >= 4)[0] ?? String(saleProduct.name);
    const categoryRoute = `/c/${categorySlug}`;
    const searchRoute = `/search?q=${encodeURIComponent(searchTerm)}`;
    const productRoute = `/p/${saleProduct.slug}`;

    const browser = await chromium.launch();

    try {
      const warmContext = await browser.newContext({
        viewport: { width: 390, height: HEIGHT },
      });
      const warmPage = await warmContext.newPage();

      try {
        const categoryReady = await warmUpPage(
          warmPage,
          categoryRoute,
          ".zf-product-grid .zf-product",
        );

        if (!categoryReady) {
          fail(`category page ${categoryRoute} showed no product within 90s`);
        }

        const searchReady = await warmUpPage(
          warmPage,
          searchRoute,
          ".zf-product-grid .zf-product",
        );

        if (!searchReady) {
          fail(`search ${searchRoute} showed no product within 90s`);
        }
      } finally {
        await warmContext.close();
      }

      for (const width of WIDTHS) {
        const publicContext = await browser.newContext({
          viewport: { width, height: HEIGHT },
        });

        await publicContext.addInitScript(
          ({ product }) => {
            window.localStorage.setItem(
              "zf-cart",
              JSON.stringify([
                {
                  productId: product.id,
                  slug: product.slug,
                  name: product.name,
                  price_cents: product.price_cents,
                  image_url: product.primary_image_url ?? null,
                  quantity: 1,
                },
              ]),
            );
          },
          { product: saleProduct },
        );

        try {
          const storefrontRoutes = [
            {
              label: "home",
              route: "/",
              containers: [".zf-room", ".zf-product", ".zf-info-card"],
              groups: [".zf-rooms", ".zf-product-grid", ".zf-carousel"],
              waitFor: ".zf-product, .zf-room",
            },
            {
              label: "category",
              route: categoryRoute,
              containers: [".zf-product"],
              groups: [".zf-product-grid", ".zf-carousel"],
              waitFor: ".zf-product-grid .zf-product",
            },
            {
              label: "search",
              route: searchRoute,
              containers: [".zf-product"],
              groups: [".zf-product-grid", ".zf-carousel"],
              waitFor: ".zf-product-grid .zf-product",
            },
            {
              label: "product",
              route: productRoute,
              containers: [
                ".zf-pdp__info",
                ".zf-pdp__gallery",
                ".zf-delivery",
                ".zf-accordion",
                ".zf-product",
              ],
              groups: [".zf-product-grid", ".zf-carousel"],
              waitFor: ".zf-pdp__info",
            },
            {
              label: "cart",
              route: "/cart",
              containers: [".zf-cart-item", ".zf-cart-summary"],
              groups: [],
              waitFor: ".zf-cart-item",
              waitForTimeout: 30000,
            },
          ];

          for (const item of storefrontRoutes) {
            await checkRoute({
              context: publicContext,
              route: item.route,
              label: item.label,
              width,
              containerSelectors: item.containers,
              groupSelectors: item.groups,
              waitForSelector: item.waitFor,
              waitForSelectorTimeout: item.waitForTimeout ?? 20000,
            });
          }

          await checkDesignBatch1({
            context: publicContext,
            width,
            routes: {
              category: categoryRoute,
              product: productRoute,
              search: searchRoute,
            },
          });
        } finally {
          await publicContext.close();
        }

        const adminContext = await browser.newContext({
          viewport: { width, height: HEIGHT },
        });
        await adminContext.addCookies([
          {
            name: "zf_admin_session",
            value: token,
            url: BASE_URL,
            httpOnly: true,
            sameSite: "Lax",
            secure: BASE_URL.startsWith("https://"),
          },
        ]);

        try {
          await checkRoute({
            context: adminContext,
            route: "/admin/products",
            label: "admin products",
            width,
            containerSelectors: ["table tbody tr"],
            groupSelectors: [],
            waitForSelector: "main",
            waitForSelectorTimeout: 30000,
          });

          await checkRoute({
            context: adminContext,
            route: "/admin/orders",
            label: "admin orders",
            width,
            containerSelectors: ["table tbody tr"],
            groupSelectors: [],
            waitForSelector: "main",
            waitForSelectorTimeout: 30000,
          });
        } finally {
          await adminContext.close();
        }
      }
    } finally {
      await browser.close().catch(() => undefined);
    }
  } finally {
    await catalog?.cleanup();
  }

  console.log("\nContainment results:");
  console.log(`${failures.length === 0 ? "PASS" : "FAIL"} containment`);
  console.log(`failures: ${failures.length}`);

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
