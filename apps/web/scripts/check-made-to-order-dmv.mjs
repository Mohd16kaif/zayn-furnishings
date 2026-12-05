import { spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  adminRequest,
  createThrowawayCatalog,
  mintDevSession,
} from "../../../scripts/lib/dev-catalog.mjs";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/$/,
  "",
);
const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/$/, "");
const WEB_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");
const SCREENSHOT_DIR = path.join(WEB_ROOT, "docs/screenshots");
const TEST_PHONE = "2025550191";
const TEST_EMAIL = "made-to-order-dmv@example.com";
const LEAD_TIME = "E2E lead time check";
const DELIVERY_MESSAGE =
  "We currently deliver only in Washington DC, Maryland and Virginia.";

function helper(...args) {
  const escaped = args.map(
    (arg) => `"${String(arg).replace(/"/g, '\\"')}"`,
  );
  const command = `pnpm --filter @zayn/api exec tsx src/scripts/e2eCheckoutHelper.ts ${escaped.join(" ")}`;
  const result = spawnSync(command, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    shell: true,
  });

  if (result.status !== 0) {
    throw new Error(
      `Helper failed (${args[0]}): ${result.stderr || result.stdout}`,
    );
  }

  const line = result.stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .pop();

  return JSON.parse(line);
}

async function assertServers() {
  const [web, api] = await Promise.all([
    fetch(BASE_URL).catch(() => null),
    fetch(`${API_URL}/health`).catch(() => null),
  ]);

  return Boolean(
    web && (web.ok || web.status < 500) && api && api.status < 500,
  );
}

async function signIn(context) {
  const start = await context.request.post(
    `${BASE_URL}/api/auth/phone-start`,
    { data: { phone: TEST_PHONE } },
  );

  if (!start.ok()) {
    throw new Error(`phone-start returned ${start.status()}`);
  }

  const verify = await context.request.post(
    `${BASE_URL}/api/auth/phone-verify`,
    { data: { phone: TEST_PHONE, code: "123456" } },
  );

  if (!verify.ok()) {
    throw new Error(`phone-verify returned ${verify.status()}`);
  }
}

async function orderCountForEmail(token, email) {
  const result = await adminRequest(
    BASE_URL,
    token,
    "GET",
    `/api/admin-proxy/admin/orders?q=${encodeURIComponent(email)}&page_size=1`,
  );

  return Number(result?.pagination?.total ?? 0);
}

async function warmThenReload(page, url, readySelector, targetSelector) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });

  if (readySelector) {
    await page.locator(readySelector).first().waitFor({ timeout: 30000 });
  }

  await page.waitForTimeout(1_200);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });

  if (targetSelector) {
    await page.locator(targetSelector).first().waitFor({ timeout: 30000 });
  }
}

async function pageHasNoOverflowAt390(page, url, readySelector) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });

  if (readySelector) {
    await page.locator(readySelector).first().waitFor({ timeout: 30000 });
  }

  await page.waitForTimeout(350);

  return page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
}

async function main() {
  if (!(await assertServers())) {
    console.error(
      `Servers not reachable (web ${BASE_URL}, api ${API_URL}). Start "pnpm dev" first.`,
    );
    process.exit(2);
  }

  const token = process.env.ADMIN_SESSION_TOKEN || mintDevSession();

  if (!token) {
    console.error(
      "Could not mint a dev admin session for the throwaway catalog.",
    );
    process.exit(2);
  }

  let madeToOrderCatalog = null;
  let soldOutCatalog = null;
  let browser = null;
  const failures = [];

  const check = (condition, message) => {
    if (!condition) {
      failures.push(message);
      console.log(`FAIL ${message}`);
    } else {
      console.log(`PASS ${message}`);
    }
  };

  try {
    await mkdir(SCREENSHOT_DIR, { recursive: true });

    madeToOrderCatalog = await createThrowawayCatalog(BASE_URL, token, {
      prefix: "e2e-mto-display",
      stockQty: 0,
      madeToOrder: true,
    });
    soldOutCatalog = await createThrowawayCatalog(BASE_URL, token, {
      prefix: "e2e-sold-out",
      stockQty: 0,
      madeToOrder: false,
    });

    const madeToOrder = madeToOrderCatalog.product;
    const soldOut = soldOutCatalog.product;

    await adminRequest(
      BASE_URL,
      token,
      "PATCH",
      "/api/admin-proxy/admin/settings",
      { lead_time_text: "" },
    );
    await new Promise((resolve) => setTimeout(resolve, 6_000));

    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    await signIn(context);
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/p/${madeToOrder.slug}`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const addButton = page.getByRole("button", { name: /^Add .* to cart$/ });
    await addButton.waitFor({ timeout: 20000 });
    check(
      await addButton.isEnabled(),
      "made-to-order product is buyable at zero stock",
    );
    const stockLabel =
      (await page
        .locator(".zf-pdp__stock-row .zf-stock")
        .first()
        .textContent()) ?? "";

    check(
      stockLabel.trim() === "Made to order",
      `product page shows made to order instead of sold out (got "${stockLabel.trim()}")`,
    );
    check(
      (await page.locator('[data-testid="lead-time"]').count()) === 0,
      "empty delivery time message shows nothing on the product page",
    );

    await addButton.click();
    await page.waitForSelector(".zf-toast", { timeout: 10000 });

    await page.goto(`${BASE_URL}/cart`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.locator(".zf-cart-item").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1_200);
    check(
      (await page.locator('[data-testid="cart-lead-time"]').count()) === 0,
      "empty delivery time message shows nothing in the cart",
    );

    await page.goto(`${BASE_URL}/checkout`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.locator("#checkout-email").waitFor({ timeout: 20000 });
    await page.waitForTimeout(1_200);
    check(
      (await page.locator('[data-testid="checkout-lead-time"]').count()) ===
        0,
      "empty delivery time message shows nothing at checkout",
    );

    await adminRequest(
      BASE_URL,
      token,
      "PATCH",
      "/api/admin-proxy/admin/settings",
      { lead_time_text: LEAD_TIME },
    );
    await new Promise((resolve) => setTimeout(resolve, 6_000));

    await warmThenReload(
      page,
      `${BASE_URL}/p/${madeToOrder.slug}`,
      "h1",
      '[data-testid="lead-time"]',
    );
    check(
      (await page.locator('[data-testid="lead-time"]').innerText()).trim() ===
        LEAD_TIME,
      "delivery time message shows on the product page",
    );

    await warmThenReload(
      page,
      `${BASE_URL}/cart`,
      ".zf-cart-item",
      '[data-testid="cart-lead-time"]',
    );
    check(
      (await page.locator('[data-testid="cart-lead-time"]').innerText()).trim() ===
        LEAD_TIME,
      "delivery time message shows in the cart",
    );

    await warmThenReload(
      page,
      `${BASE_URL}/checkout`,
      "#checkout-email",
      '[data-testid="checkout-lead-time"]',
    );
    check(
      (await page
        .locator('[data-testid="checkout-lead-time"]')
        .innerText()).trim() === LEAD_TIME,
      "delivery time message shows at checkout",
    );

    await page.goto(`${BASE_URL}/p/${soldOut.slug}`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const soldOutButton = page.getByRole("button", { name: "Sold out" });
    await soldOutButton.waitFor({ timeout: 20000 });
    check(
      await soldOutButton.isDisabled(),
      "a normal product still sells out at zero stock",
    );

    const email = `${Date.now().toString(36)}-${TEST_EMAIL}`;
    const beforeCount = await orderCountForEmail(token, email);
    const response = await context.request.post(`${BASE_URL}/api/orders`, {
      headers: {
        "Idempotency-Key": crypto.randomUUID(),
        "Content-Type": "application/json",
      },
      data: {
        items: [{ product_id: madeToOrder.id, quantity: 1 }],
        zip: "90210",
        email,
        shipping_address: {
          name: "Delivery Test",
          line1: "1 Test Street",
          city: "Beverly Hills",
          state: "CA",
          zip: "90210",
        },
        sms_opt_in: false,
      },
    });
    const responseBody = await response.json().catch(() => null);
    const afterCount = await orderCountForEmail(token, email);

    check(
      response.status() === 422 &&
        responseBody?.error === DELIVERY_MESSAGE,
      "a non-DMV address is rejected with the shared message",
    );
    check(
      beforeCount === 0 && afterCount === 0,
      "a rejected non-DMV order leaves no order row",
    );

    const host = new URL(BASE_URL).hostname;
    await context.addCookies([
      {
        name: "zf_admin_session",
        value: token,
        domain: host,
        path: "/",
      },
    ]);

    check(
      await pageHasNoOverflowAt390(
        page,
        `${BASE_URL}/p/${madeToOrder.slug}`,
        "h1",
      ),
      "product page fits 390 px",
    );
    check(
      await pageHasNoOverflowAt390(page, `${BASE_URL}/cart`, ".zf-cart-item"),
      "cart fits 390 px",
    );
    check(
      await pageHasNoOverflowAt390(
        page,
        `${BASE_URL}/checkout`,
        "#checkout-email",
      ),
      "checkout fits 390 px",
    );
    check(
      await pageHasNoOverflowAt390(
        page,
        `${BASE_URL}/admin/products`,
        ".zf-admin-table",
      ),
      "admin products list fits 390 px",
    );
    check(
      await pageHasNoOverflowAt390(
        page,
        `${BASE_URL}/admin/products/new`,
        "#product-name",
      ),
      "admin product form fits 390 px",
    );

    helper("cleanup", TEST_PHONE, "");
  } finally {
    try {
      await adminRequest(
        BASE_URL,
        token,
        "PATCH",
        "/api/admin-proxy/admin/settings",
        { lead_time_text: "" },
      );
    } catch {
      // The throwaway database is dropped after this check.
    }

    await madeToOrderCatalog?.cleanup();
    await soldOutCatalog?.cleanup();
    await browser?.close().catch(() => undefined);
  }

  if (failures.length > 0) {
    console.error(`${failures.length} made-to-order / DMV check(s) failed`);
    process.exitCode = 1;
  } else {
    console.log("ALL MADE-TO-ORDER / DMV CHECKS PASSED");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
