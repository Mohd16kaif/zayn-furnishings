import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  adminRequest,
  createThrowawayCatalog,
  uniqueSuffix,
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
const ADMIN_TOKEN = process.env.ADMIN_SESSION_TOKEN || "";
const IMAGE_PATH = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "images",
  "home",
  "room-living.jpg",
);

const failures = [];

function fail(message) {
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function pass(message) {
  console.log(`PASS ${message}`);
}

function cookieHeader() {
  return `zf_admin_session=${ADMIN_TOKEN}`;
}

async function adminStatus(method, requestPath, data) {
  const response = await fetch(`${BASE_URL}${requestPath}`, {
    method,
    headers: {
      cookie: cookieHeader(),
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const text = await response.text();
  let parsed = null;

  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  return { status: response.status, data: parsed };
}

async function uploadImage(requestPath, field) {
  const form = new FormData();
  const file = readFileSync(IMAGE_PATH);

  form.append(
    field,
    new Blob([file], { type: "image/jpeg" }),
    "photo-framing-check.jpg",
  );

  const response = await fetch(`${BASE_URL}${requestPath}`, {
    method: "POST",
    headers: { cookie: cookieHeader() },
    body: form,
    cache: "no-store",
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`${requestPath} upload returned ${response.status}: ${text.slice(0, 200)}`);
  }

  return JSON.parse(text);
}

async function publicJson(requestPath) {
  const response = await fetch(`${API_URL}${requestPath}`, {
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`${requestPath} returned ${response.status}`);
  }

  return response.json();
}

async function pageHtml(route) {
  const response = await fetch(`${BASE_URL}${route}`, {
    cache: "no-store",
    headers: { "user-agent": "photo-framing-check/1.0" },
  });

  return { status: response.status, body: await response.text() };
}

async function waitForHtml(route, pattern, timeoutMs = 150_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const result = await pageHtml(route);

    if (result.status === 200 && pattern.test(result.body)) {
      return result;
    }

    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }

  return pageHtml(route);
}

function hasObjectPosition(body, x, y) {
  return new RegExp(
    `object-position:\\s*${x}%\\s+${y}%`,
    "i",
  ).test(body);
}

async function run() {
  if (!ADMIN_TOKEN) {
    fail("photo framing needs an admin session");
    return;
  }

  const suffix = uniqueSuffix();
  let catalog = null;
  let room = null;
  let faq = null;
  let infoCard = null;
  let browser = null;

  try {
    catalog = await createThrowawayCatalog(BASE_URL, ADMIN_TOKEN, {
      prefix: "framing",
    });

    await uploadImage(
      `/api/admin-proxy/admin/categories/${catalog.category.id}/image`,
      "file",
    );
    const categoryUpdate = await adminStatus(
      "PATCH",
      `/api/admin-proxy/admin/categories/${catalog.category.id}`,
      { focal_x: 15, focal_y: 85 },
    );

    if (
      categoryUpdate.status === 200 &&
      categoryUpdate.data?.focal_x === 15 &&
      categoryUpdate.data?.focal_y === 85
    ) {
      pass("category focus values saved");
    } else {
      fail(`category focus values were not saved (${categoryUpdate.status})`);
    }

    const productImages = await uploadImage(
      `/api/admin-proxy/admin/products/${catalog.product.id}/images`,
      "files",
    );
    const productImageId = productImages?.[0]?.id;
    const productImageUpdate = await adminStatus(
      "PATCH",
      `/api/admin-proxy/admin/products/${catalog.product.id}/images/${productImageId}`,
      { focal_x: 20, focal_y: 80 },
    );

    if (
      productImageUpdate.status === 200 &&
      productImageUpdate.data?.focal_x === 20 &&
      productImageUpdate.data?.focal_y === 80
    ) {
      pass("product image focus values saved");
    } else {
      fail(
        `product image focus values were not saved (${productImageUpdate.status})`,
      );
    }

    room = await adminRequest(
      BASE_URL,
      ADMIN_TOKEN,
      "POST",
      "/api/admin-proxy/admin/content",
      {
        type: "room_tile",
        title: `photo framing room ${suffix}`,
        link_url: `/c/${catalog.category.slug}`,
        is_active: true,
      },
    );

    await uploadImage(
      `/api/admin-proxy/admin/content/${room.id}/image`,
      "file",
    );

    const roomUpdate = await adminStatus(
      "PATCH",
      `/api/admin-proxy/admin/content/${room.id}`,
      { focal_x: 10, focal_y: 90 },
    );

    if (
      roomUpdate.status === 200 &&
      roomUpdate.data?.focal_x === 10 &&
      roomUpdate.data?.focal_y === 90
    ) {
      pass("room tile focus values saved");
    } else {
      fail(`room tile focus values were not saved (${roomUpdate.status})`);
    }

    faq = await adminRequest(
      BASE_URL,
      ADMIN_TOKEN,
      "POST",
      "/api/admin-proxy/admin/content",
      {
        type: "faq",
        title: `photo framing FAQ ${suffix}`,
        body: "Photo framing check answer.",
        is_active: false,
      },
    );

    infoCard = await adminRequest(
      BASE_URL,
      ADMIN_TOKEN,
      "POST",
      "/api/admin-proxy/admin/content",
      {
        type: "info_card",
        title: `photo framing info ${suffix}`,
        body: "Photo framing check text.",
        is_active: false,
      },
    );

    const publicContent = await publicJson("/api/public/content/home");
    const publicRoom = (publicContent.room_tile ?? []).find(
      (block) => block.id === room.id,
    );

    if (publicRoom?.focal_x === 10 && publicRoom?.focal_y === 90) {
      pass("public content API returns room tile focus values");
    } else {
      fail("public content API did not return room tile focus values");
    }

    const publicCategories = await publicJson("/api/public/categories");
    const publicCategory = publicCategories.find(
      (category) => category.id === catalog.category.id,
    );

    if (
      publicCategory?.focal_x === 15 &&
      publicCategory?.focal_y === 85
    ) {
      pass("public categories API returns focus values");
    } else {
      fail("public categories API did not return focus values");
    }

    const publicProducts = await publicJson(
      `/api/public/products?q=${encodeURIComponent(catalog.product.name)}&page_size=10`,
    );
    const publicProduct = publicProducts.items.find(
      (product) => product.id === catalog.product.id,
    );

    if (
      publicProduct?.primary_image_focal_x === 20 &&
      publicProduct?.primary_image_focal_y === 80
    ) {
      pass("public products API returns primary image focus values");
    } else {
      fail("public products API did not return primary image focus values");
    }

    const accepted = await adminStatus(
      "PATCH",
      `/api/admin-proxy/admin/content/${room.id}`,
      { focal_x: 0, focal_y: 100 },
    );

    if (accepted.status === 200) {
      pass("focus values 0 and 100 are accepted");
    } else {
      fail(`focus values 0 and 100 returned ${accepted.status}`);
    }

    for (const value of [101, -1, 50.5]) {
      const rejected = await adminStatus(
        "PATCH",
        `/api/admin-proxy/admin/content/${room.id}`,
        { focal_x: value, focal_y: 50 },
      );

      if (rejected.status === 422) {
        pass(`focus value ${value} is rejected with 422`);
      } else {
        fail(`focus value ${value} returned ${rejected.status}, expected 422`);
      }
    }

    await adminStatus(
      "PATCH",
      `/api/admin-proxy/admin/content/${room.id}`,
      { focal_x: 10, focal_y: 90 },
    );

    const home = await waitForHtml(
      "/",
      /object-position:\s*10%\s+90%/i,
    );

    if (hasObjectPosition(home.body, 10, 90)) {
      pass("room tile object-position appears in storefront HTML");
    } else {
      fail("room tile object-position did not appear in storefront HTML");
    }

    const productPage = await waitForHtml(
      `/p/${catalog.product.slug}`,
      /object-position:\s*20%\s+80%/i,
      30_000,
    );

    if (hasObjectPosition(productPage.body, 20, 80)) {
      pass("product image object-position appears in storefront HTML");
    } else {
      fail("product image object-position did not appear in storefront HTML");
    }

    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 390, height: 900 },
    });

    try {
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

      const page = await context.newPage();

      await page.goto(`${BASE_URL}/admin/content`, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await page.getByRole("tab", { name: "FAQ" }).click();
      await page.getByText(faq.title).first().waitFor({ timeout: 30_000 });

      if ((await page.getByText("No photo").count()) === 0) {
        pass("FAQ list does not show a No photo box");
      } else {
        fail("FAQ list still shows a No photo box");
      }

      await page.getByRole("tab", { name: "Info cards" }).click();
      await page.getByText(infoCard.title).first().waitFor({ timeout: 30_000 });

      if ((await page.getByText("No photo").count()) === 0) {
        pass("info card list does not show a No photo box");
      } else {
        fail("info card list still shows a No photo box");
      }

      await page.getByRole("tab", { name: "Shop by room" }).click();
      const roomRow = page
        .locator("div")
        .filter({ hasText: room.title })
        .filter({ has: page.getByRole("button", { name: "Edit" }) })
        .last();
      await roomRow.getByRole("button", { name: "Edit" }).click();
      await page
        .getByText("What stays visible", { exact: true })
        .first()
        .waitFor({ timeout: 30_000 });
      await page
        .getByText("Drag the photo to choose what stays visible.")
        .first()
        .waitFor({ timeout: 30_000 });

      const contentLayout = await page.evaluate(() => {
        const reset = Array.from(
          document.querySelectorAll("button"),
        ).find((button) => button.textContent?.includes("Reset to center"));
        const sliders = Array.from(
          document.querySelectorAll('input[type="range"]'),
        );

        return {
          overflow:
            document.documentElement.scrollWidth > window.innerWidth,
          resetHeight: reset ? reset.getBoundingClientRect().height : 0,
          sliderHeights: sliders.map(
            (slider) => slider.getBoundingClientRect().height,
          ),
          sliderCount: sliders.length,
          frameCount: document.querySelectorAll(
            '[style*="aspect-ratio"]',
          ).length,
        };
      });

      if (!contentLayout.overflow) {
        pass("content focus editor fits 390px without horizontal scroll");
      } else {
        fail("content focus editor overflows horizontally at 390px");
      }

      if (contentLayout.sliderCount === 2) {
        pass("content focus editor has two focus sliders");
      } else {
        fail(
          `content focus editor has ${contentLayout.sliderCount} sliders, expected 2`,
        );
      }

      if (
        contentLayout.sliderHeights.every((height) => height >= 44) &&
        contentLayout.resetHeight >= 44
      ) {
        pass("content focus editor controls are at least 44px tall");
      } else {
        fail(
          `content focus editor controls are undersized: sliders ${JSON.stringify(
            contentLayout.sliderHeights,
          )}, reset ${contentLayout.resetHeight}`,
        );
      }

      await page.goto(`${BASE_URL}/admin/products/${catalog.product.id}`, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await page
        .getByText("What stays visible", { exact: true })
        .first()
        .waitFor({ timeout: 30_000 });

      const productOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );

      if (!productOverflow) {
        pass("product photo focus editor fits 390px without horizontal scroll");
      } else {
        fail("product photo focus editor overflows horizontally at 390px");
      }
    } finally {
      await context.close();
    }
  } finally {
    if (browser) {
      await browser.close();
    }

    for (const row of [room, faq, infoCard]) {
      if (row?.id) {
        await adminStatus(
          "DELETE",
          `/api/admin-proxy/admin/content/${row.id}`,
        );
      }
    }

    if (catalog) {
      await catalog.cleanup();
    }
  }
}

await run();

if (failures.length > 0) {
  console.log(`\n${failures.length} photo framing check(s) failed`);
  process.exitCode = 1;
} else {
  console.log("\nAll photo framing checks passed");
}
