import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  createThrowawayCatalog,
  mintDevSession,
  uniqueSuffix,
} from "./lib/dev-catalog.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const requireApi = createRequire(
  path.join(REPO_ROOT, "apps", "api", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");
const sharp = requireApi("sharp");

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const ADMIN_TOKEN =
  process.env.ADMIN_SESSION_TOKEN || mintDevSession() || "";
const REPORT_DIR = path.join(REPO_ROOT, "reports", "2026-12-11-photo-fit");
const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 1366, height: 768 },
];
const THEMES = ["light", "dark"];
const MAT = [255, 255, 255];
const SHAPES = [
  {
    key: "tall",
    width: 600,
    height: 1000,
    color: [198, 40, 40],
    name: "tall 600x1000",
  },
  {
    key: "wide",
    width: 1600,
    height: 700,
    color: [22, 138, 90],
    name: "wide 1600x700",
  },
  {
    key: "square",
    width: 800,
    height: 800,
    color: [37, 92, 214],
    name: "square 800x800",
  },
];

let checks = 0;
const failures = [];

function pass(message) {
  checks += 1;
  console.log(`PASS ${message}`);
}

function fail(message) {
  checks += 1;
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function crc32(buffer) {
  let crc = 0xffffffff;

  for (const byte of buffer) {
    crc ^= byte;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(
    crc32(Buffer.concat([typeBuffer, data])),
    0,
  );

  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function solidPng(width, height, [red, green, blue]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const rowLength = 1 + width * 3;
  const raw = Buffer.alloc(rowLength * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowLength;
    raw[rowStart] = 0;

    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 3;
      raw[offset] = red;
      raw[offset + 1] = green;
      raw[offset + 2] = blue;
    }
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function uploadImage(productId, shape, suffix) {
  const form = new FormData();

  form.append(
    "files",
    new Blob([solidPng(shape.width, shape.height, shape.color)], {
      type: "image/png",
    }),
    `photo-fit-${shape.key}-${suffix}.png`,
  );

  const response = await fetch(
    `${BASE_URL}/api/admin-proxy/admin/products/${productId}/images`,
    {
      method: "POST",
      headers: { cookie: `zf_admin_session=${ADMIN_TOKEN}` },
      body: form,
      cache: "no-store",
    },
  );
  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `upload for ${shape.key} returned ${response.status}: ${text.slice(0, 200)}`,
    );
  }

  const images = JSON.parse(text);

  if (!Array.isArray(images) || !images[0]?.url) {
    throw new Error(`upload for ${shape.key} returned no image`);
  }

  return images[0];
}

async function waitForImage(locator) {
  const deadline = Date.now() + 45_000;

  await locator.waitFor({ state: "visible", timeout: 45_000 });

  while (Date.now() < deadline) {
    try {
      const ready = await locator.evaluate(
        (image) => image.complete && image.naturalWidth > 0,
      );

      if (ready) {
        await locator.page().waitForTimeout(150);
        return;
      }
    } catch {
      // A navigation or recompile can replace the image mid-check.
    }

    await locator.page().waitForTimeout(200);
  }

  throw new Error("image did not finish loading");
}

async function waitForCartPriceRefresh(page) {
  const timeout = 15_000;

  try {
    await page
      .locator(".zf-cart-page__refreshing")
      .waitFor({ state: "detached", timeout });
  } catch {
    throw new Error(
      `cart price refresh did not finish: .zf-cart-page__refreshing was still attached after ${timeout}ms`,
    );
  }
}

async function waitForStableImageRect(locator, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  const readRect = () =>
    locator.evaluate((image) => {
      const rect = image.getBoundingClientRect();

      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    });
  let previous = await readRect();

  while (Date.now() < deadline) {
    await locator.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }),
    );
    const next = await readRect();
    const unchanged = ["x", "y", "width", "height"].every(
      (key) => Math.abs(next[key] - previous[key]) < 0.01,
    );

    if (unchanged) {
      return;
    }

    previous = next;
  }

  throw new Error(
    `image rect stayed unstable for ${timeout}ms before the screenshot`,
  );
}

async function measureOnce(locator, frameLocator, shape, label, fileKey) {
  await locator.scrollIntoViewIfNeeded();
  await waitForImage(locator);
  await waitForStableImageRect(locator);

  const info = await locator.evaluate((image) => {
    const style = window.getComputedStyle(image);
    const rect = image.getBoundingClientRect();

    return {
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      width: rect.width,
      height: rect.height,
    };
  });
  const frameRect = await frameLocator.evaluate((element) => {
    const rect = element.getBoundingClientRect();

    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
  });
  const buffer = await locator.screenshot({
    type: "png",
    animations: "disabled",
  });
  writeFileSync(path.join(REPORT_DIR, `${fileKey}.png`), buffer);

  const { data, info: png } = await sharp(buffer)
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (info.objectFit !== "contain") {
    fail(`${label}: object-fit is ${info.objectFit}, expected contain`);
    return;
  }

  if (
    info.objectPosition !== "50% 50%" &&
    info.objectPosition !== "center center"
  ) {
    fail(
      `${label}: object-position is ${info.objectPosition}, expected centered`,
    );
    return;
  }

  if (
    info.naturalWidth === 0 ||
    info.naturalHeight === 0
  ) {
    fail(`${label}: the photo has no natural size`);
    return;
  }

  const naturalRatio = info.naturalWidth / info.naturalHeight;
  const expectedRatio = shape.width / shape.height;

  if (Math.abs(naturalRatio / expectedRatio - 1) > 0.03) {
    fail(
      `${label}: natural ratio ${naturalRatio.toFixed(
        3,
      )} does not match ${shape.name} ratio ${expectedRatio.toFixed(3)}`,
    );
    return;
  }

  const expectedScale = Math.min(
    info.width / info.naturalWidth,
    info.height / info.naturalHeight,
  );
  const expectedWidth = info.naturalWidth * expectedScale;
  const expectedHeight = info.naturalHeight * expectedScale;
  let minX = png.width;
  let minY = png.height;
  let maxX = -1;
  let maxY = -1;
  let matches = 0;

  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const offset = (y * png.width + x) * png.channels;

      if (
        Math.abs(data[offset] - shape.color[0]) <= 45 &&
        Math.abs(data[offset + 1] - shape.color[1]) <= 45 &&
        Math.abs(data[offset + 2] - shape.color[2]) <= 45
      ) {
        matches += 1;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    fail(`${label}: the synthetic photo colour was not painted`);
    return;
  }

  const paintedWidth = maxX - minX + 1;
  const paintedHeight = maxY - minY + 1;
  const paintedRatio = paintedWidth / paintedHeight;
  const expectedArea = expectedWidth * expectedHeight;
  const paintedArea = paintedWidth * paintedHeight;

  if (Math.abs(paintedRatio / naturalRatio - 1) > 0.04) {
    fail(
      `${label}: painted ${paintedWidth}x${paintedHeight} ratio ${paintedRatio.toFixed(
        3,
      )} does not match natural ${naturalRatio.toFixed(3)}`,
    );
    return;
  }

  if (
    Math.abs(paintedWidth - expectedWidth) > 2 ||
    Math.abs(paintedHeight - expectedHeight) > 2
  ) {
    fail(
      `${label}: painted ${paintedWidth}x${paintedHeight} differs from expected ${expectedWidth.toFixed(
        1,
      )}x${expectedHeight.toFixed(1)}`,
    );
    return;
  }

  if (paintedArea < expectedArea * 0.85) {
    fail(
      `${label}: only ${Math.round(
        (paintedArea / expectedArea) * 100,
      )}% of the photo is painted (cropped)`,
    );
    return;
  }

  if (matches < expectedArea * 0.85) {
    fail(
      `${label}: only ${Math.round(
        (matches / expectedArea) * 100,
      )}% of the photo pixels are visible`,
    );
    return;
  }

  if (
    info.width > frameRect.width + 1 ||
    info.height > frameRect.height + 1
  ) {
    fail(
      `${label}: image box ${info.width}x${info.height} exceeds frame ${frameRect.width}x${frameRect.height}`,
    );
    return;
  }

  if (
    paintedWidth < info.width - 2 &&
    paintedHeight < info.height - 2
  ) {
    fail(`${label}: photo fills both axes, so contain is not framing it`);
    return;
  }

  if (paintedWidth < info.width - 2 || paintedHeight < info.height - 2) {
    const corner = (2 * png.width + 2) * png.channels;
    const cornerMatchesMat =
      Math.abs(data[corner] - MAT[0]) <= 24 &&
      Math.abs(data[corner + 1] - MAT[1]) <= 24 &&
      Math.abs(data[corner + 2] - MAT[2]) <= 24;
    const cornerIsLight =
      data[corner] >= 238 &&
      data[corner + 1] >= 238 &&
      data[corner + 2] >= 238;

    if (!cornerMatchesMat && !cornerIsLight) {
      fail(`${label}: the photo mat is not a light neutral`);
      return;
    }
  }

  pass(
    `${label}: whole ${shape.name} photo ${paintedWidth}x${paintedHeight} inside ${Math.round(
      info.width,
    )}x${Math.round(info.height)} frame`,
  );
}

async function measure(locator, frameLocator, shape, label, fileKey) {
  let lastError = null;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await measureOnce(locator, frameLocator, shape, label, fileKey);
      return;
    } catch (error) {
      lastError = error;
      await locator.page().waitForTimeout(500);
    }
  }

  throw lastError;
}

async function waitForCard(page, name) {
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    const count = await page.locator(".zf-product", { hasText: name }).count();

    if (count > 0) {
      return;
    }

    await page.waitForTimeout(1_500);
    await page.reload({ waitUntil: "domcontentloaded" });
  }

  throw new Error(`card for ${name} did not appear`);
}

async function run() {
  if (!ADMIN_TOKEN) {
    fail("photo fit check needs an admin session");
    return;
  }

  mkdirSync(REPORT_DIR, { recursive: true });
  const suffix = uniqueSuffix();
  const prefix = `photofit-${suffix}`;
  const catalogs = [];
  const products = [];
  let browser = null;

  try {
    for (const shape of SHAPES) {
      const catalog = await createThrowawayCatalog(BASE_URL, ADMIN_TOKEN, {
        prefix: `${prefix}-${shape.key}`,
      });
      catalogs.push(catalog);
      const image = await uploadImage(catalog.product.id, shape, suffix);
      products.push({ shape, catalog, image });
    }

    const searchUrl = `${BASE_URL}/search?q=${encodeURIComponent(prefix)}`;

    browser = await chromium.launch();

    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
        });
        const sizeKey = `${viewport.width}x${viewport.height}`;
        const cart = products.map(({ catalog, image }) => ({
          productId: catalog.product.id,
          slug: catalog.product.slug,
          name: catalog.product.name,
          price_cents: catalog.product.price_cents,
          image_url: image.url,
          quantity: 1,
        }));

        await context.addInitScript(
          ({ cartItems, selectedTheme }) => {
            try {
              window.localStorage.setItem(
                "zf-cart",
                JSON.stringify(cartItems),
              );
              window.localStorage.setItem("zf-theme", selectedTheme);
            } catch {
              // Storage may be unavailable in tests; the check still runs.
            }
          },
          { cartItems: cart, selectedTheme: theme },
        );

        try {
          const page = await context.newPage();

          await page.goto(searchUrl, {
            waitUntil: "domcontentloaded",
            timeout: 45_000,
          });

          for (const { shape, catalog } of products) {
            const name = catalog.product.name;
            await waitForCard(page, name);
            await page.waitForTimeout(750);
            const card = page
              .locator(".zf-product", { hasText: name })
              .first();
            await measure(
              card.locator(".zf-product__media img"),
              card.locator(".zf-product__media"),
              shape,
              `${sizeKey} ${theme} ${shape.key} card`,
              `${sizeKey}-${theme}-${shape.key}-card`,
            );
          }

          for (const { shape, catalog } of products) {
            await page.goto(`${BASE_URL}/p/${catalog.product.slug}`, {
              waitUntil: "domcontentloaded",
              timeout: 45_000,
            });
            const gallery = page.locator(".zf-gallery__main");
            const galleryImage = gallery.locator("img").first();
            await measure(
              galleryImage,
              gallery,
              shape,
              `${sizeKey} ${theme} ${shape.key} gallery`,
              `${sizeKey}-${theme}-${shape.key}-gallery`,
            );

            const thumbFits = await page
              .locator(".zf-gallery__thumb img")
              .evaluateAll((images) =>
                images.map(
                  (image) => window.getComputedStyle(image).objectFit,
                ),
              );

            if (thumbFits.every((fit) => fit === "contain")) {
              pass(`${sizeKey} ${theme} ${shape.key} gallery thumbs use contain`);
            } else {
              fail(
                `${sizeKey} ${theme} ${shape.key} gallery thumbs use ${thumbFits.join(
                  ", ",
                )}`,
              );
            }

            await page.evaluate(() => window.scrollTo(0, 0));
            await page.waitForTimeout(150);
            const fitsViewport = await gallery.evaluate((element) => {
              const rect = element.getBoundingClientRect();

              return (
                rect.top >= 0 &&
                rect.bottom <= window.innerHeight + 1 &&
                rect.left >= 0 &&
                rect.right <= window.innerWidth + 1
              );
            });

            if (fitsViewport) {
              pass(
                `${sizeKey} ${theme} ${shape.key} gallery main fits the viewport without scrolling`,
              );
            } else {
              const rect = await gallery.evaluate((element) => {
                const bounds = element.getBoundingClientRect();

                return {
                  top: bounds.top,
                  bottom: bounds.bottom,
                  viewport: window.innerHeight,
                };
              });
              fail(
                `${sizeKey} ${theme} ${shape.key} gallery main is off-screen (top ${Math.round(
                  rect.top,
                )}, bottom ${Math.round(rect.bottom)}, viewport ${rect.viewport})`,
              );
            }

            await page.screenshot({
              path: path.join(
                REPORT_DIR,
                `${sizeKey}-${theme}-${shape.key}-gallery-page.png`,
              ),
              fullPage: false,
            });
          }

          await page.goto(`${BASE_URL}/cart`, {
            waitUntil: "domcontentloaded",
            timeout: 45_000,
          });

          for (const { shape, catalog } of products) {
            const name = catalog.product.name;
            const line = page
              .locator(".zf-cart-item", { hasText: name })
              .first();
            await line.waitFor({ state: "visible", timeout: 45_000 });
            await waitForCartPriceRefresh(page);
            await measure(
              line.locator(".zf-cart-item__media img"),
              line.locator(".zf-cart-item__media"),
              shape,
              `${sizeKey} ${theme} ${shape.key} cart line`,
              `${sizeKey}-${theme}-${shape.key}-cart`,
            );
          }

          await context.addCookies([
            {
              name: "zf_admin_session",
              value: ADMIN_TOKEN,
              url: BASE_URL,
              httpOnly: true,
              sameSite: "Lax",
              secure: BASE_URL.startsWith("https://"),
            },
          ]);
          await page.goto(
            `${BASE_URL}/admin/products?search=${encodeURIComponent(prefix)}`,
            { waitUntil: "domcontentloaded", timeout: 45_000 },
          );

          for (const { shape, catalog } of products) {
            const name = catalog.product.name;
            const row = page
              .locator("tr", { hasText: name })
              .first();
            await row.waitFor({ state: "visible", timeout: 45_000 });
            await measure(
              row.locator("img").first(),
              row.locator("img").first(),
              shape,
              `${sizeKey} ${theme} ${shape.key} admin thumbnail`,
              `${sizeKey}-${theme}-${shape.key}-admin`,
            );
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    if (browser) {
      await browser.close();
    }

    for (const catalog of catalogs) {
      await catalog.cleanup();
    }
  }
}

await run();

console.log(
  `\n${checks} photo fit checks run, ${failures.length} failed`,
);

if (failures.length > 0) {
  process.exitCode = 1;
} else {
  console.log("All photo fit checks passed");
}
