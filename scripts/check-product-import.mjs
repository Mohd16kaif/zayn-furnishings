import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");
const requireApi = createRequire(
  path.join(REPO_ROOT, "apps", "api", "package.json"),
);
const postgresModule = requireApi("postgres");
const postgres = postgresModule.default ?? postgresModule;
const shared = requireApi("@zayn/shared");

const {
  PRODUCT_IMPORT_COLUMN_DEFINITION,
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_BYTES,
} = shared;

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const TOKEN = process.env.ADMIN_SESSION_TOKEN;
const HEADER = PRODUCT_IMPORT_COLUMNS.join(",");
const REQUIRED_COLUMNS = PRODUCT_IMPORT_COLUMN_DEFINITION.filter(
  (column) => column.required,
).map((column) => column.name);
const OPTIONAL_COLUMNS = PRODUCT_IMPORT_COLUMN_DEFINITION.filter(
  (column) => !column.required,
).map((column) => column.name);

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

function check(condition, message) {
  if (condition) {
    pass(message);
  } else {
    fail(message);
  }

  return condition;
}

function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

function adminCookie(token) {
  return `zf_admin_session=${token}`;
}

function csvRow(values) {
  return PRODUCT_IMPORT_COLUMNS.map((column) => values[column] ?? "").join(",");
}

function csvFile(rows) {
  return `${HEADER}\r\n${rows.map(csvRow).join("\r\n")}\r\n`;
}

async function ownerJson(method, requestPath, data) {
  const response = await fetch(`${BASE_URL}${requestPath}`, {
    method,
    headers: {
      cookie: adminCookie(TOKEN),
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `${method} ${requestPath} returned ${response.status}${
        text ? `: ${text.slice(0, 200)}` : ""
      }`,
    );
  }

  return text ? JSON.parse(text) : null;
}

async function measureOverflow(page) {
  return page.evaluate(() => {
    const tableOverflows = Array.from(
      document.querySelectorAll(".zf-admin-table-wrap"),
    )
      .map((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }))
      .filter((entry) => entry.scrollWidth > entry.clientWidth + 1);

    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      tableOverflows,
    };
  });
}

async function checkNoOverflow(page, label, width) {
  await page.setViewportSize({ width, height: 800 });
  await page.waitForTimeout(250);

  const result = await measureOverflow(page);
  const ok =
    result.scrollWidth <= result.clientWidth + 1 &&
    result.tableOverflows.length === 0;

  check(
    ok,
    `no horizontal overflow on ${label} at ${width}px${
      ok ? "" : ` (${JSON.stringify(result)})`
    }`,
  );
}

async function createStaffSession(database, suffix) {
  const email = `e2e-staff-${suffix}@example.com`;
  const [admin] = await database`
    insert into admin_users (email, role, is_active)
    values (${email}, 'staff', true)
    returning id
  `;
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

  await database`
    insert into admin_sessions (
      admin_user_id,
      token_hash,
      expires_at,
      last_used_at,
      created_ip,
      user_agent
    )
    values (
      ${admin.id},
      ${tokenHash},
      ${expiresAt},
      now(),
      '127.0.0.1',
      'e2e-product-import'
    )
  `;

  return {
    token,
    async cleanup() {
      await database`delete from admin_sessions where admin_user_id = ${admin.id}`;
      await database`delete from admin_users where id = ${admin.id}`;
    },
  };
}

async function main() {
  const suffix = uniqueSuffix();
  const prefix = `E2E-IMP-${suffix}`;
  const database = process.env.DATABASE_URL
    ? postgres(process.env.DATABASE_URL, {
        max: 1,
        prepare: false,
        onnotice: () => {},
      })
    : null;
  let browser = null;
  let staff = null;

  try {
    await ownerJson("POST", "/api/admin-proxy/admin/products", {
      name: `${prefix} Existing`,
      price_cents: 100,
      sku: `${prefix}-EXIST`,
      status: "draft",
    });

    browser = await chromium.launch();
    const ownerContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    await ownerContext.addCookies([
      {
        name: "zf_admin_session",
        value: TOKEN,
        url: BASE_URL,
        httpOnly: true,
        sameSite: "Lax",
        secure: BASE_URL.startsWith("https://"),
      },
    ]);
    const page = await ownerContext.newPage();

    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector(".zf-admin-shell", { timeout: 15000 });
    const importLink = page.locator('a[href="/admin/products/import"]');
    await importLink
      .first()
      .waitFor({ state: "visible", timeout: 15000 })
      .catch(() => undefined);
    check(
      (await importLink.count()) > 0,
      "owner sees the Import products button on the Products page",
    );

    await page.goto(`${BASE_URL}/admin/products/import`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector(".zf-admin-shell", { timeout: 15000 });
    await page
      .getByRole("heading", { name: "Import products", level: 1 })
      .waitFor({ timeout: 15000 });
    pass("owner can open the Import products page");

    const help = page.getByText("Required columns:", { exact: false }).first();
    const helpText = (await help.textContent()) ?? "";
    check(
      helpText.includes(`Required columns: ${REQUIRED_COLUMNS.join(", ")}`),
      "help lists the required columns from the shared definition",
    );
    check(
      helpText.includes(`Optional columns: ${OPTIONAL_COLUMNS.join(", ")}`),
      "help lists the optional columns from the shared definition",
    );

    const templateHref = await page
      .locator('a[download="product-import-template.csv"]')
      .getAttribute("href");
    const templatePrefix = "data:text/csv;charset=utf-8,";
    const templateText =
      templateHref && templateHref.startsWith(templatePrefix)
        ? decodeURIComponent(templateHref.slice(templatePrefix.length))
        : null;
    check(
      templateText !== null && templateText.trim() === HEADER,
      "Download CSV template contains only the header row",
    );

    await checkNoOverflow(page, "Import products page", 390);
    await checkNoOverflow(page, "Import products page", 1280);

    const smallTargets = await page.evaluate(() => {
      return Array.from(
        document.querySelectorAll(
          ".zf-admin-shell button, .zf-admin-shell a[class]",
        ),
      )
        .map((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();

          return {
            text: (element.textContent ?? "").trim().slice(0, 40),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            visible:
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              rect.width > 0 &&
              rect.height > 0,
          };
        })
        .filter(
          (entry) =>
            entry.visible && (entry.height < 43.5 || entry.width < 43.5),
        );
    });
    check(
      smallTargets.length === 0,
      `interactive targets meet 44px on the import page${
        smallTargets.length === 0
          ? ""
          : ` (${JSON.stringify(smallTargets)})`
      }`,
    );

    const fileInput = page.locator("#product-import-file");
    const previewButton = page.getByRole("button", {
      name: "Preview",
      exact: true,
    });
    const importButton = page.getByRole("button", {
      name: "Import drafts",
      exact: true,
    });

    await fileInput.setInputFiles({
      name: "products.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(`${HEADER}\r\n`),
    });
    await page
      .getByText("Choose a file ending in .csv.")
      .waitFor({ timeout: 5000 });
    check(
      await previewButton.isDisabled(),
      "wrong-type files are rejected before sending",
    );

    await fileInput.setInputFiles({
      name: "too-big.csv",
      mimeType: "text/csv",
      buffer: Buffer.alloc(PRODUCT_IMPORT_MAX_BYTES + 1, 0x41),
    });
    await page
      .getByText("The CSV must be 5 MB or smaller.")
      .waitFor({ timeout: 5000 });
    check(
      await previewButton.isDisabled(),
      "over-size files are rejected before sending",
    );

    const errorCsv = csvFile([
      { sku: `${prefix}-EXIST`, name: "Existing Row", colour: "Black" },
      { sku: `${prefix}-NEW`, name: "New Chair" },
      { sku: `${prefix}-BAD`, name: "" },
    ]);
    const errorFileName = `${prefix}-error.csv`;
    await fileInput.setInputFiles({
      name: errorFileName,
      mimeType: "text/csv",
      buffer: Buffer.from(errorCsv),
    });
    await page
      .getByText(errorFileName)
      .waitFor({ state: "visible", timeout: 5000 });
    await previewButton.click();
    await page
      .getByTestId("import-count-create")
      .waitFor({ timeout: 15000 });

    check(
      (await page.getByTestId("import-count-create").innerText()).trim() ===
        "1",
      "preview counts one row to create",
    );
    check(
      (await page.getByTestId("import-count-skip").innerText()).trim() ===
        "1",
      "preview counts one existing SKU as skipped",
    );
    check(
      (await page.getByTestId("import-count-error").innerText()).trim() ===
        "1",
      "preview counts one error row",
    );
    await page
      .getByText("Name is required.", { exact: false })
      .first()
      .waitFor({ timeout: 5000 });
    pass("preview shows the reason for the error row");
    check(
      await importButton.isDisabled(),
      "Import is disabled while a blocking error exists",
    );

    const cleanCsv = csvFile([
      {
        sku: `${prefix}-NEW1`,
        name: "Imported Chair One",
        colour: "Black",
        material: "Oak",
        width_in: "20",
        depth_in: "21",
        height_in: "32",
      },
      {
        sku: `${prefix}-NEW2`,
        name: "Imported Chair Two",
        colour: "White",
        width_in: "18",
        depth_in: "19",
        height_in: "30",
      },
    ]);
    const cleanFileName = `${prefix}-clean.csv`;
    await fileInput.setInputFiles({
      name: cleanFileName,
      mimeType: "text/csv",
      buffer: Buffer.from(cleanCsv),
    });
    await page
      .getByTestId("import-count-create")
      .waitFor({ state: "detached", timeout: 5000 })
      .catch(() => undefined);
    check(
      (await page.getByTestId("import-count-create").count()) === 0,
      "choosing another file clears the old preview",
    );
    await previewButton.click();
    await page
      .getByTestId("import-count-create")
      .waitFor({ timeout: 15000 });
    check(
      (await page.getByTestId("import-count-create").innerText()).trim() ===
        "2",
      "clean preview counts two rows to create",
    );
    check(
      (await page.getByTestId("import-count-skip").innerText()).trim() ===
        "0",
      "clean preview counts zero skipped rows",
    );
    check(
      (await page.getByTestId("import-count-error").innerText()).trim() ===
        "0",
      "clean preview counts zero error rows",
    );
    check(
      !(await importButton.isDisabled()),
      "Import is enabled after a clean preview",
    );

    await checkNoOverflow(page, "Import preview", 390);
    await checkNoOverflow(page, "Import preview", 1280);

    await page.route(
      "**/api/admin-proxy/admin/products/import/apply",
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error:
              "This preview has expired. Preview the file again before importing.",
          }),
        });
      },
    );
    await importButton.click();
    await page.getByRole("dialog").waitFor({ timeout: 5000 });
    await page
      .getByRole("button", { name: "Confirm import", exact: true })
      .click();
    await page
      .getByText("The preview expired. Choose Preview again.")
      .waitFor({ timeout: 10000 });
    pass("expired preview token shows the expiry message");
    check(
      await page.getByText(cleanFileName).first().isVisible(),
      "the file stays selected after an expired preview",
    );
    await page.unroute("**/api/admin-proxy/admin/products/import/apply");

    await previewButton.click();
    await page
      .getByTestId("import-count-create")
      .waitFor({ timeout: 15000 });
    check(
      (await page.getByTestId("import-count-create").innerText()).trim() ===
        "2",
      "re-preview after expiry counts two rows to create",
    );
    await importButton.click();
    await page.getByRole("dialog").waitFor({ timeout: 5000 });
    await page
      .getByRole("button", { name: "Confirm import", exact: true })
      .click();
    await page.getByTestId("import-result").waitFor({ timeout: 20000 });
    check(
      (await page.getByTestId("import-result-created").innerText()).trim() ===
        "2",
      "apply creates two draft products",
    );
    check(
      (await page.getByTestId("import-result-skipped").innerText()).trim() ===
        "0",
      "first apply reports zero skipped rows",
    );
    check(
      (await page.getByTestId("import-result-errors").innerText()).trim() ===
        "0",
      "first apply reports zero error rows",
    );

    if (database) {
      const created = await database`
        select status, price_cents, stock_qty, made_to_order
        from products
        where sku in (${`${prefix}-NEW1`}, ${`${prefix}-NEW2`})
      `;
      const imageCount = await database`
        select count(*)::int as count
        from product_images
        where product_id in (
          select id from products where sku like ${`${prefix}-NEW%`}
        )
      `;

      check(
        created.length === 2 &&
          created.every(
            (row) =>
              row.status === "draft" &&
              row.price_cents === 0 &&
              row.stock_qty === 0 &&
              row.made_to_order === true,
          ),
        "imported products are drafts with no price, stock, or images",
      );
      check(
        imageCount[0]?.count === 0,
        "imported products have no images",
      );
    }

    await previewButton.click();
    await page
      .getByTestId("import-count-create")
      .waitFor({ timeout: 15000 });
    check(
      (await page.getByTestId("import-count-create").innerText()).trim() ===
        "0",
      "second preview shows zero rows to create",
    );
    check(
      (await page.getByTestId("import-count-skip").innerText()).trim() ===
        "2",
      "second preview shows both existing SKUs skipped",
    );
    await importButton.click();
    await page.getByRole("dialog").waitFor({ timeout: 5000 });
    await page
      .getByRole("button", { name: "Confirm import", exact: true })
      .click();
    await page.getByTestId("import-result").waitFor({ timeout: 20000 });
    check(
      (await page.getByTestId("import-result-created").innerText()).trim() ===
        "0",
      "applying the same file twice creates zero products",
    );
    check(
      (await page.getByTestId("import-result-skipped").innerText()).trim() ===
        "2",
      "applying the same file twice skips everything",
    );

    await page
      .getByRole("link", { name: "View products that need a price" })
      .click();
    await page.waitForURL("**/admin/products?price_needed=true", {
      timeout: 15000,
    });
    await page.waitForSelector(".zf-admin-shell", { timeout: 15000 });
    await page
      .getByTestId("price-needed-badge")
      .first()
      .waitFor({ timeout: 15000 });
    check(
      (await page.locator("#product-status-filter").inputValue()) ===
        "price_needed",
      "the result link opens the Products list filtered to Price needed",
    );
    check(
      (await page.getByText("Imported Chair One", { exact: false }).count()) >
        0,
      "the Price needed filter lists imported drafts",
    );
    check(
      (await page.getByText(`${prefix} Existing`, { exact: false }).count()) ===
        0,
      "the Price needed filter excludes drafts that already have a price",
    );

    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector(".zf-admin-shell", { timeout: 15000 });
    await page.selectOption("#product-status-filter", "price_needed");
    await page
      .getByTestId("price-needed-badge")
      .first()
      .waitFor({ timeout: 15000 });
    check(
      (await page.getByText("Imported Chair One", { exact: false }).count()) >
        0,
      "the Price needed option in the Status filter works",
    );

    if (database) {
      staff = await createStaffSession(database, suffix);
      const staffContext = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      await staffContext.addCookies([
        {
          name: "zf_admin_session",
          value: staff.token,
          url: BASE_URL,
          httpOnly: true,
          sameSite: "Lax",
          secure: BASE_URL.startsWith("https://"),
        },
      ]);
      const staffPage = await staffContext.newPage();

      await staffPage.goto(`${BASE_URL}/admin/products`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await staffPage.waitForSelector(".zf-admin-shell", { timeout: 15000 });
      check(
        (await staffPage
          .locator('a[href="/admin/products/import"]')
          .count()) === 0,
        "staff do not see the Import products button",
      );

      await staffPage.goto(`${BASE_URL}/admin/products/import`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await staffPage.waitForSelector(".zf-admin-shell", { timeout: 15000 });
      await staffPage
        .getByText("Only the owner can import products")
        .first()
        .waitFor({ timeout: 15000 });
      pass("staff cannot open the Import products page");

      const staffForm = new FormData();
      staffForm.append(
        "file",
        new Blob([Buffer.from(csvFile([{ sku: `${prefix}-STAFF`, name: "Staff" }]))], {
          type: "text/csv",
        }),
        "staff.csv",
      );
      const staffResponse = await fetch(
        `${BASE_URL}/api/admin-proxy/admin/products/import/preview`,
        {
          method: "POST",
          headers: { cookie: adminCookie(staff.token) },
          body: staffForm,
          cache: "no-store",
        },
      );
      check(
        staffResponse.status === 403,
        `staff cannot call the preview API (HTTP ${staffResponse.status})`,
      );

      await staffContext.close();
    } else {
      fail("staff checks require DATABASE_URL");
    }
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }

    if (staff) {
      await staff.cleanup().catch(() => undefined);
    }

    if (database) {
      await database`
        delete from products where sku like ${`${prefix}%`}
      `.catch(() => undefined);
      await database.end().catch(() => undefined);
    }
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} product import check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log("\nPASS: product import and price needed checks.");
  }
}

main().catch((error) => {
  console.error(
    `FAIL: product import checks could not finish: ${
      error instanceof Error ? error.message : error
    }`,
  );
  process.exitCode = 1;
});
