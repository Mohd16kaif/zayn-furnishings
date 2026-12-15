import assert from "node:assert/strict";
import process from "node:process";
import { chromium } from "@playwright/test";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const TOKEN = process.env.ADMIN_SESSION_TOKEN;

if (!TOKEN) {
  console.error(
    "ADMIN_SESSION_TOKEN is required. Mint one with pnpm --filter @zayn/api admin:mint-dev-session.",
  );
  process.exit(1);
}

async function addAdminCookie(context) {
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
}

async function assertLoginRedirect(page, path) {
  await page.goto(`${BASE_URL}${path}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForURL(/\/admin\/login(?:\?.*)?$/, { timeout: 20000 });

  const url = new URL(page.url());
  assert.equal(url.pathname, "/admin/login");
}

async function assertAdminBranding(
  page,
  label,
  expectedTitle = "K&M Furniture Gallery Admin",
) {
  const title = await page.title();
  assert.equal(title, expectedTitle);
  const html = await page.content();
  assert.equal(
    /Zayn/i.test(html),
    false,
    `${label} still renders the old "Zayn" brand text.`,
  );
  assert.equal(
    /kandmfurniture(?!\.com)/i.test(html),
    false,
    `${label} still renders the old lowercase brand text.`,
  );
  console.log(
    `${label} title is "${title}" and renders no old brand text.`,
  );
}

async function main() {
  const browser = await chromium.launch();
  let failures = 0;

  try {
    const context = await browser.newContext();
    await addAdminCookie(context);

    const meResponse = await context.request.get(
      `${BASE_URL}/api/admin-auth/me`,
    );
    assert.equal(meResponse.status(), 200);
    const admin = await meResponse.json();
    assert.equal(typeof admin.email, "string");
    assert.equal(typeof admin.role, "string");

    const page = await context.newPage();

    await page.goto(`${BASE_URL}/admin`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page
      .getByRole("button", { name: "Logout" })
      .waitFor({ timeout: 20000 });
    await page.getByText(admin.email, { exact: false }).first().waitFor();
    assert.equal(new URL(page.url()).pathname, "/admin");
    await assertAdminBranding(page, "/admin");

    const sidebarMark = page
      .locator('aside img[alt="K&M Furniture Gallery"]')
      .first();
    await sidebarMark.waitFor({ timeout: 20000 });
    const markBox = await sidebarMark.evaluate((element) => ({
      width: element.getAttribute("width"),
      height: element.getAttribute("height"),
      loaded: element.complete && element.naturalWidth > 0,
    }));
    assert.ok(Number(markBox.width) > 0 && Number(markBox.height) > 0);
    assert.equal(markBox.loaded, true);
    console.log(
      `Sidebar mark loaded with explicit ${markBox.width}x${markBox.height} and alt text.`,
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const adminOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(adminOverflow, false);
    console.log("No horizontal overflow on /admin at 390px.");
    await page.setViewportSize({ width: 1280, height: 900 });

    console.log(`/admin renders admin shell for ${admin.email} (${admin.role}).`);

    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page
      .getByRole("button", { name: "Logout" })
      .waitFor({ timeout: 20000 });
    await page.getByText(admin.email, { exact: false }).first().waitFor();
    assert.equal(new URL(page.url()).pathname, "/admin/products");
    console.log("/admin/products renders the admin shell with the same email.");

    await page.goto(`${BASE_URL}/admin/settings`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    const storeNameInput = page.getByLabel("Store name");
    await storeNameInput.waitFor({ timeout: 20000 });
    assert.equal(await storeNameInput.isEnabled(), true);
    assert.equal(
      await page
        .getByText("Only the owner can make changes.", { exact: true })
        .count(),
      0,
    );
    console.log(
      "Owner-only settings controls are enabled from the role returned by /admin/me.",
    );

    const documentCookie = await page.evaluate(() => document.cookie);
    assert.equal(documentCookie.includes("zf_admin_session"), false);
    const cookies = await context.cookies(BASE_URL);
    const adminCookie = cookies.find(
      (cookie) => cookie.name === "zf_admin_session",
    );
    assert.ok(adminCookie);
    assert.equal(adminCookie.httpOnly, true);
    console.log("zf_admin_session is HttpOnly (not visible to document.cookie).");

    await page.goto(`${BASE_URL}/admin/content`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector("#announcement-starts-at", { timeout: 20000 });
    await page.waitForTimeout(300);
    assert.equal(
      await page.locator("#announcement-starts-at").inputValue(),
      "",
    );
    console.log('Announcement "Starts showing" is empty by default.');
    await assertAdminBranding(page, "/admin/content");

    await page.getByRole("button", { name: "Logout" }).click();
    await page.waitForURL(/\/admin\/login(?:\?.*)?$/, { timeout: 20000 });

    await assertAdminBranding(page, "/admin/login", "Admin sign in");
    await page
      .locator('img[alt="K&M Furniture Gallery"]')
      .first()
      .waitFor({ timeout: 20000 });
    await page.getByLabel("Email address").waitFor({ timeout: 20000 });
    await page.getByLabel("Password").waitFor({ timeout: 20000 });
    const loginText = await page.locator("body").innerText();
    assert.equal(
      /Code sent|Verifying|Send code|Six-digit|email you a six-digit/i.test(
        loginText,
      ),
      false,
      "Logout left code-login text on the page.",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const loginOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(loginOverflow, false);
    console.log("No horizontal overflow on /admin/login at 390px.");

    const afterLogoutCookies = await context.cookies(BASE_URL);
    assert.equal(
      afterLogoutCookies.some(
        (cookie) => cookie.name === "zf_admin_session",
      ),
      false,
    );
    console.log("Logout clears the zf_admin_session cookie.");

    await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => undefined);
    await page.waitForURL(/\/admin\/login(?:\?.*)?$/, { timeout: 20000 });
    assert.equal(new URL(page.url()).pathname, "/admin/login");
    assert.equal(
      await page.getByRole("button", { name: "Logout" }).count(),
      0,
    );
    console.log("Back after logout redirects to a clean /admin/login.");

    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForURL(/\/admin\/login(?:\?.*)?$/, { timeout: 20000 });
    assert.equal(new URL(page.url()).pathname, "/admin/login");
    console.log("/admin/products redirects to /admin/login after logout.");

    const anonymousContext = await browser.newContext();
    const anonymousPage = await anonymousContext.newPage();
    await assertLoginRedirect(anonymousPage, "/admin/products");
    console.log("/admin/products redirects to /admin/login without a cookie.");

    const invalidContext = await browser.newContext();
    await invalidContext.addCookies([
      {
        name: "zf_admin_session",
        value: "invalid-admin-session-token",
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
        secure: BASE_URL.startsWith("https://"),
      },
    ]);
    const invalidPage = await invalidContext.newPage();
    await assertLoginRedirect(invalidPage, "/admin/products");
    console.log(
      "/admin/products redirects to /admin/login with an invalid cookie.",
    );
  } catch (error) {
    failures += 1;
    console.error("FAIL: admin cookie-session check.");
    console.error(error instanceof Error ? error.message : error);
  } finally {
    await browser.close();
  }

  if (failures > 0) {
    process.exitCode = 1;
    return;
  }

  console.log("PASS: admin cookie-session Playwright checks.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
