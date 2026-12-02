import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  adminRequest,
  createThrowawayCatalog,
  deleteProduct,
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
const TOKEN = process.env.ADMIN_SESSION_TOKEN;

if (!TOKEN) {
  console.error(
    "ADMIN_SESSION_TOKEN is required. Run this check through pnpm check:e2e.",
  );
  process.exit(1);
}

const failures = [];

function pass(message) {
  console.log(`PASS ${message}`);
}

function fail(message) {
  failures.push(message);
  console.log(`FAIL ${message}`);
}

function assertCheck(condition, message) {
  if (condition) {
    pass(message);
  } else {
    fail(message);
  }
}

async function waitFor(predicate, timeoutMs = 10_000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await predicate()) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  return false;
}

function cartItem(product, quantity) {
  return {
    productId: product.id,
    slug: product.slug,
    name: product.name,
    price_cents: product.price_cents,
    image_url: product.primary_image_url ?? null,
    quantity,
  };
}

function isInsideViewport(box, viewport) {
  if (!box || !viewport) {
    return false;
  }

  return (
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.x + box.width <= viewport.width + 0.5 &&
    box.y + box.height <= viewport.height + 0.5
  );
}

async function checkSettingsToasts(browser, settings) {
  const baseCookie = {
    name: "zf_admin_session",
    value: TOKEN,
    url: BASE_URL,
    httpOnly: true,
    sameSite: "Lax",
    secure: BASE_URL.startsWith("https://"),
  };

  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    });
    await context.addCookies([baseCookie]);
    const page = await context.newPage();
    let failNext = false;

    await page.route(
      "**/api/admin-proxy/admin/settings",
      async (route) => {
        if (route.request().method() !== "PATCH") {
          await route.continue();
          return;
        }

        if (failNext) {
          failNext = false;
          await new Promise((resolve) => setTimeout(resolve, 150));
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Simulated settings failure" }),
          });
          return;
        }

        const payload = JSON.parse(route.request().postData() || "{}");
        await new Promise((resolve) => setTimeout(resolve, 150));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...settings, ...payload }),
        });
      },
    );

    try {
      await page.goto(`${BASE_URL}/admin/settings`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });

      const save = page.getByRole("button", { name: "Save settings" });
      await save.waitFor({ timeout: 30000 });
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      await page.waitForTimeout(250);

      const scrolled = await page.evaluate(() => window.scrollY > 0);
      assertCheck(scrolled, `settings page is scrolled at ${width}px`);

      await save.click();
      const successToast = page
        .locator(".zf-admin-toast--success")
        .filter({ hasText: "Settings saved." });
      await successToast.waitFor({ timeout: 10000 });

      const stackPosition = await page
        .locator(".zf-admin-toast-stack")
        .evaluate((element) => getComputedStyle(element).position);
      const messageSize = await successToast
        .locator(".zf-admin-toast__message")
        .evaluate((element) =>
          Number.parseFloat(getComputedStyle(element).fontSize),
        );
      const successInView = isInsideViewport(
        await successToast.boundingBox(),
        page.viewportSize(),
      );

      assertCheck(
        stackPosition === "fixed",
        `admin toast stack is fixed at ${width}px`,
      );
      assertCheck(
        messageSize >= 14,
        `admin toast text is at least 14px at ${width}px`,
      );
      assertCheck(
        successInView && (await successToast.isVisible()),
        `settings success toast is visible inside the viewport at ${width}px`,
      );
      assertCheck(
        (await successToast.getAttribute("role")) === "status",
        `settings success toast uses role=status at ${width}px`,
      );

      await successToast
        .getByRole("button", { name: "Dismiss message" })
        .click();

      const inlineSuccess = await page
        .locator(".bg-green-50")
        .filter({ hasText: "Settings saved." })
        .count();
      assertCheck(
        inlineSuccess === 0,
        `settings has no inline success banner at ${width}px`,
      );

      failNext = true;
      await waitFor(async () => await save.isEnabled(), 10000);
      await save.click();

      const errorToast = page
        .locator(".zf-admin-toast--error")
        .filter({ hasText: "Could not save" });
      await errorToast.waitFor({ timeout: 10000 });

      assertCheck(
        (await errorToast.getAttribute("role")) === "alert",
        `settings error toast uses role=alert at ${width}px`,
      );

      await page.waitForTimeout(1200);
      assertCheck(
        await errorToast.isVisible(),
        `settings error toast stays visible at ${width}px`,
      );

      await errorToast
        .getByRole("button", { name: "Dismiss message" })
        .click();

      await waitFor(async () => await save.isEnabled(), 10000);
      await save.click();
      await waitFor(
        async () => (await page.locator(".zf-admin-toast").count()) >= 1,
        10000,
      );
      await waitFor(async () => await save.isEnabled(), 10000);
      await save.click();

      const stacked = await waitFor(
        async () => (await page.locator(".zf-admin-toast").count()) >= 2,
        10000,
      );
      assertCheck(
        stacked,
        `two quick settings actions show two toasts at ${width}px`,
      );

      const boxes = await page.locator(".zf-admin-toast").evaluateAll(
        (nodes) =>
          nodes.map((node) => {
            const rect = node.getBoundingClientRect();

            return {
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
              left: rect.left,
            };
          }),
      );
      const overlapping = boxes.some((first, firstIndex) =>
        boxes.some(
          (second, secondIndex) =>
            secondIndex > firstIndex &&
            first.left < second.right &&
            second.left < first.right &&
            first.top < second.bottom &&
            second.top < first.bottom,
        ),
      );

      assertCheck(
        boxes.length >= 2 && !overlapping,
        `stacked settings toasts do not overlap at ${width}px`,
      );
    } finally {
      await context.close();
    }
  }
}

async function checkCartUndo(browser, first, second) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  });
  await context.addInitScript(
    ({ items }) => {
      window.localStorage.setItem("zf-cart", JSON.stringify(items));
    },
    { items: [cartItem(first, 2), cartItem(second, 1)] },
  );
  const page = await context.newPage();
  const firstName = first.name;
  const secondName = second.name;

  try {
    await page.goto(`${BASE_URL}/cart`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.locator(".zf-cart-item").first().waitFor({ timeout: 30000 });

    assertCheck(
      (await page.locator(".zf-cart-item").count()) === 2,
      "cart starts with two items",
    );

    await page
      .locator(".zf-cart-item")
      .filter({ hasText: firstName })
      .getByRole("button", { name: `Remove ${firstName} from cart` })
      .click();

    const removed = await waitFor(
      async () => (await page.locator(".zf-cart-item").count()) === 1,
    );
    assertCheck(removed, "cart remove removes the item immediately");

    const toast = page.locator(".zf-toast");
    await toast.waitFor({ timeout: 5000 });
    assertCheck(
      (await toast.getAttribute("role")) === "status",
      "cart undo toast uses role=status",
    );
    assertCheck(
      /removed/i.test(await toast.innerText()),
      "cart undo toast explains the removal",
    );

    const undo = toast.getByRole("button", { name: "Undo" });
    assertCheck(
      (await undo.count()) === 1,
      "cart undo toast exposes an Undo button",
    );
    await undo.focus();
    assertCheck(
      await undo.evaluate((element) => element === document.activeElement),
      "cart Undo button is keyboard focusable",
    );
    await page.keyboard.press("Enter");

    const restored = await waitFor(async () => {
      const rows = page.locator(".zf-cart-item");

      if ((await rows.count()) !== 2) {
        return false;
      }

      return (await rows.first().innerText()).includes(firstName);
    });
    assertCheck(
      restored,
      "cart undo restores the item at its original position",
    );

    const restoredQuantity = await page
      .locator(".zf-cart-item")
      .first()
      .locator(".zf-qty-stepper__value")
      .innerText();
    assertCheck(
      restoredQuantity.trim() === "2",
      "cart undo restores the original quantity",
    );

    await page
      .locator(".zf-cart-item")
      .filter({ hasText: secondName })
      .getByRole("button", { name: `Remove ${secondName} from cart` })
      .click();
    await waitFor(
      async () => (await page.locator(".zf-cart-item").count()) === 1,
    );

    await page
      .locator(".zf-cart-item")
      .filter({ hasText: firstName })
      .getByRole("button", { name: `Remove ${firstName} from cart` })
      .click();
    await waitFor(
      async () => (await page.locator(".zf-cart-item").count()) === 0,
    );

    const emptyToast = page.locator(".zf-toast");
    await emptyToast.waitFor({ timeout: 5000 });
    assertCheck(
      (await page.getByText("Your cart is empty").count()) > 0,
      "removing the last item shows the empty cart",
    );
    assertCheck(
      await emptyToast.isVisible(),
      "cart undo toast survives the empty cart",
    );

    await emptyToast.getByRole("button", { name: "Undo" }).click();
    const lastRestored = await waitFor(
      async () => (await page.locator(".zf-cart-item").count()) === 1,
    );
    assertCheck(
      lastRestored,
      "cart undo restores the last removed item",
    );
  } finally {
    await context.close();
  }
}

async function checkOptimisticToggle(
  browser,
  product,
  category,
  contentBlock,
) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await context.addCookies([
    {
      name: "zf_admin_session",
      value: TOKEN,
      url: BASE_URL,
      httpOnly: true,
      sameSite: "Lax",
      secure: BASE_URL.startsWith("https://"),
    },
  ]);
  const page = await context.newPage();
  const productRoute = `**/api/admin-proxy/admin/products/${product.id}`;
  let interceptedPatches = 0;

  await page.route(productRoute, async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }

    interceptedPatches += 1;
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "Simulated failure" }),
    });
  });

  try {
    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });

    const row = page.locator("tr").filter({ hasText: product.name });
    await row.waitFor({ timeout: 30000 });
    await row
      .getByText("Active", { exact: true })
      .first()
      .waitFor({ timeout: 10000 });

    await row
      .getByRole("button", { name: `Move ${product.name} to draft` })
      .click();

    const optimistic = await waitFor(async () => {
      const text = await row.innerText();
      return text.includes("Draft");
    }, 5000);
    assertCheck(
      optimistic,
      "product status changes optimistically before the request resolves",
    );

    const errorToast = page
      .getByRole("alert")
      .filter({ hasText: "Simulated failure" });
    await errorToast.waitFor({ timeout: 10000 });

    const rolledBack = await waitFor(async () => {
      const text = await row.innerText();
      return text.includes("Active");
    }, 10000);
    assertCheck(
      rolledBack,
      "failed optimistic product toggle rolls back and shows an error toast",
    );
    assertCheck(
      interceptedPatches === 1,
      "the simulated product toggle request was intercepted once",
    );

    await page.unroute(productRoute);

    await row
      .getByRole("button", { name: `Move ${product.name} to draft` })
      .click();

    const successToast = page
      .getByRole("status")
      .filter({ hasText: "Product moved to draft." });
    await successToast.waitFor({ timeout: 10000 });

    const undo = successToast.getByRole("button", { name: "Undo" });
    await undo.focus();
    assertCheck(
      await undo.evaluate((element) => element === document.activeElement),
      "admin undo button is keyboard focusable",
    );
    await page.keyboard.press("Enter");

    const undone = await waitFor(async () => {
      const text = await row.innerText();
      return text.includes("Active");
    }, 10000);
    assertCheck(undone, "admin undo restores the previous product status");

    await page.goto(`${BASE_URL}/admin/categories`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const categoryRow = page
      .locator("div.border-b")
      .filter({ hasText: category.name })
      .first();
    await categoryRow.waitFor({ timeout: 30000 });
    await categoryRow
      .getByRole("button", { name: `Hide ${category.name}` })
      .click();

    const categoryToast = page
      .getByRole("status")
      .filter({ hasText: "Category hidden." });
    await categoryToast.waitFor({ timeout: 10000 });
    await categoryToast.getByRole("button", { name: "Undo" }).click();

    const categoryRestored = await waitFor(async () => {
      const text = await categoryRow.innerText();
      return text.includes("Active") && text.includes("Hide");
    }, 10000);
    assertCheck(
      categoryRestored,
      "category undo restores the active state",
    );

    await page.goto(`${BASE_URL}/admin/content`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const contentRow = page
      .locator("div.border-b")
      .filter({ hasText: contentBlock.title })
      .first();
    await contentRow.waitFor({ timeout: 30000 });
    await contentRow.getByRole("button", { name: "Hide" }).click();

    const contentToast = page
      .getByRole("status")
      .filter({ hasText: "Content hidden." });
    await contentToast.waitFor({ timeout: 10000 });
    await contentToast.getByRole("button", { name: "Undo" }).click();

    const contentRestored = await waitFor(async () => {
      const text = await contentRow.innerText();
      return text.includes("Live") && text.includes("Hide");
    }, 10000);
    assertCheck(
      contentRestored,
      "content undo restores the live state",
    );
  } finally {
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch();
  let catalog = null;
  let secondProduct = null;
  let contentBlock = null;

  try {
    catalog = await createThrowawayCatalog(BASE_URL, TOKEN, {
      prefix: "speed",
      stockQty: 5,
    });

    const suffix = uniqueSuffix();
    secondProduct = await adminRequest(
      BASE_URL,
      TOKEN,
      "POST",
      "/api/admin-proxy/admin/products",
      {
        name: `speed second product ${suffix}`,
        price_cents: 2000,
        sku: `SPEED-2-${suffix}`,
        status: "active",
        stock_qty: 5,
        category_id: catalog.category.id,
      },
    );

    contentBlock = await adminRequest(
      BASE_URL,
      TOKEN,
      "POST",
      "/api/admin-proxy/admin/content",
      {
        type: "announcement",
        title: `speed announcement ${suffix}`,
        is_active: true,
      },
    );

    await checkCartUndo(browser, catalog.product, secondProduct);
    await checkOptimisticToggle(
      browser,
      catalog.product,
      catalog.category,
      contentBlock,
    );

    const settings = await adminRequest(
      BASE_URL,
      TOKEN,
      "GET",
      "/api/admin-proxy/admin/settings",
    );
    await checkSettingsToasts(browser, settings);
  } catch (error) {
    fail(
      `perceived-speed checks could not finish: ${
        error instanceof Error ? error.message : error
      }`,
    );
  } finally {
    await browser.close();

    if (contentBlock?.id) {
      await adminRequest(
        BASE_URL,
        TOKEN,
        "DELETE",
        `/api/admin-proxy/admin/content/${contentBlock.id}`,
      ).catch(() => undefined);
    }

    if (secondProduct?.id) {
      await deleteProduct(BASE_URL, TOKEN, secondProduct.id).catch(
        () => undefined,
      );
    }

    await catalog?.cleanup();
  }

  console.log("\nPerceived-speed check results:");
  console.log(
    failures.length === 0
      ? "PASS perceived speed"
      : `FAIL perceived speed (${failures.length} failure(s))`,
  );

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
