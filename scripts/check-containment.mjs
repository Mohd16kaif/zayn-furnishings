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
