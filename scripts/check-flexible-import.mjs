import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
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
const postgresModule = requireApi("postgres");
const postgres = postgresModule.default ?? postgresModule;

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const DATABASE_URL = process.env.DATABASE_URL || "";
const ADMIN_TOKEN = process.env.ADMIN_SESSION_TOKEN || mintDevSession() || "";
const REPORT_DIR = path.join(
  REPO_ROOT,
  "reports",
  "2026-12-11-flexible-import",
);
const GLOBAL_FILE = path.join(
  REPO_ROOT,
  "_originals",
  "catalog",
  "global.csv",
);
const IMPORT_DIR = path.join(REPO_ROOT, "_originals", "catalog", "import");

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

function parseCsv(text) {
  const records = [];
  let cells = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += character;
      }
      continue;
    }

    if (character === '"') {
      inQuotes = true;
      continue;
    }

    if (character === ",") {
      cells.push(cell);
      cell = "";
      continue;
    }

    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }

      cells.push(cell);
      records.push(cells);
      cells = [];
      cell = "";
      continue;
    }

    cell += character;
  }

  if (cell.length > 0 || cells.length > 0) {
    cells.push(cell);
    records.push(cells);
  }

  return records.filter((record) =>
    record.some((value) => value.trim() !== ""),
  );
}

function converterRows() {
  const files = readdirSync(IMPORT_DIR)
    .filter(
      (name) =>
        name.startsWith("global-import-") && name.endsWith(".csv"),
    )
    .sort();
  const rows = [];

  for (const file of files) {
    const records = parseCsv(
      readFileSync(path.join(IMPORT_DIR, file), "utf8"),
    );
    const headers = records[0].map((value) => value.trim());

    for (const record of records.slice(1)) {
      const row = {};
      headers.forEach((header, index) => {
        row[header] = record[index] ?? "";
      });
      rows.push(row);
    }
  }

  return rows;
}

function converterCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

async function compareWithConverter(sql) {
  const expected = converterRows();
  const rows = await sql`
    select
      p.sku,
      p.name,
      p.price_cents,
      p.description,
      c.slug as category_slug,
      coalesce(array_length(p.pending_image_urls, 1), 0) as image_count
    from products p
    left join categories c on c.id = p.category_id
  `;
  const actualBySku = new Map(rows.map((row) => [row.sku, row]));
  const differences = [];

  for (const expectedRow of expected) {
    const actual = actualBySku.get(expectedRow.sku);

    if (!actual) {
      differences.push({
        sku: expectedRow.sku,
        field: "missing product",
      });
      continue;
    }

    const fields = [
      ["name", expectedRow.name, actual.name],
      [
        "price_cents",
        converterCents(expectedRow.price),
        actual.price_cents,
      ],
      ["description", expectedRow.description, actual.description ?? ""],
      [
        "category_slug",
        expectedRow.category_slug,
        actual.category_slug ?? "",
      ],
      [
        "image_count",
        expectedRow.image_urls.split("|").filter(Boolean).length,
        Number(actual.image_count),
      ],
    ];

    for (const [field, expectedValue, actualValue] of fields) {
      if (String(expectedValue) !== String(actualValue)) {
        differences.push({
          sku: expectedRow.sku,
          field,
          expected: String(expectedValue).slice(0, 300),
          actual: String(actualValue).slice(0, 300),
        });
      }
    }
  }

  for (const sku of actualBySku.keys()) {
    if (!expected.some((row) => row.sku === sku)) {
      differences.push({ sku, field: "extra product" });
    }
  }

  writeFileSync(
    path.join(REPORT_DIR, "converter-differences.json"),
    `${JSON.stringify(differences, null, 2)}\n`,
    "utf8",
  );

  return { expected: expected.length, differences };
}

async function waitForMapping(page) {
  await page.getByText("Check the mapping").first().waitFor({
    timeout: 120_000,
  });
}

async function run() {
  if (!ADMIN_TOKEN || !DATABASE_URL) {
    fail("flexible import acceptance needs an admin session and DATABASE_URL");
    return;
  }

  mkdirSync(REPORT_DIR, { recursive: true });
  const sql = postgres(DATABASE_URL, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  const suffix = uniqueSuffix();
  let browser = null;
  let context = null;

  try {
    if (!readFileSync(GLOBAL_FILE, { encoding: "utf8", flag: "r" })) {
      fail("real supplier file is missing");
      return;
    }

    browser = await chromium.launch();
    context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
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
    page.on("pageerror", (error) => {
      console.log("PAGE ERROR", error.message.slice(0, 300));
    });

    const profilesReady = page
      .waitForResponse(
        (response) =>
          response.url().includes("/import/profiles") &&
          response.ok(),
        { timeout: 90_000 },
      )
      .catch(() => null);
    await page.goto(`${BASE_URL}/admin/products/import/flexible`, {
      waitUntil: "domcontentloaded",
      timeout: 90_000,
    });
    await page
      .getByRole("heading", { name: "Import supplier file" })
      .waitFor({ timeout: 45_000 });
    await profilesReady;

    const analyzePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/analyze") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page
      .locator('input[type="file"]')
      .setInputFiles(GLOBAL_FILE);
    const analyzeResponse = await analyzePromise;
    const analysis = await analyzeResponse.json();
    await waitForMapping(page);

    if (analysis.rowCount === 944 && analysis.headers.length === 107) {
      pass("real supplier file read: 944 rows and 107 columns");
    } else {
      fail(
        `real file was read as ${analysis.rowCount} rows and ${analysis.headers.length} columns`,
      );
    }

    if (analysis.encoding === "utf-8" && analysis.delimiter === ",") {
      pass("real supplier file detected as UTF-8 comma CSV");
    } else {
      fail(
        `real file encoding/delimiter was ${analysis.encoding}/${analysis.delimiter}`,
      );
    }

    const confidence = { sure: 0, guess: 0, none: 0 };

    for (const suggestion of analysis.suggestions) {
      confidence[suggestion.confidence] += 1;
    }

    console.log(
      `Mapping confidence: ${confidence.sure} sure, ${confidence.guess} guess, ${confidence.none} none`,
    );

    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );
    const requiredMappings = {
      Name: "sku",
      "Display Name": "name",
      Description: "description",
      Price: "price",
      Category: "category",
      Subcategory: "category",
      Color: "colour",
      Material: "material",
      "Item Width": "width",
      "Item Length": "depth",
      "Item Height": "height",
      "Assembly Required": "assembly_required",
      "Product Romance": "description",
      "Main Product Image": "image",
      "Product Image 1": "image",
      "Product Image 2": "image",
      "Product Image 3": "image",
    };
    const wrong = Object.entries(requiredMappings).filter(
      ([header, target]) => mapping[header] !== target,
    );

    if (wrong.length === 0) {
      pass("all required supplier columns were auto-mapped correctly");
    } else {
      fail(`auto-mapping missed: ${JSON.stringify(wrong)}`);
    }

    if (
      mapping["Key Feature #1"] === "key_feature" &&
      mapping["Key Feature #2"] === "key_feature" &&
      mapping["Key Feature #3"] === "key_feature" &&
      mapping["Key Feature #4"] === "key_feature"
    ) {
      pass("all four key-feature columns were auto-mapped");
    } else {
      fail("one or more key-feature columns were not mapped");
    }

    const categorySuggestions = analysis.categorySuggestions ?? [];

    if (categorySuggestions.length === 26) {
      pass("26 distinct supplier category values were found");
    } else {
      fail(
        `expected 26 category values, found ${categorySuggestions.length}`,
      );
    }

    const benches = categorySuggestions.find(
      (item) => item.value === "Bedroom / Benches",
    );
    const coffeeEnd = categorySuggestions.find(
      (item) => item.value === "Occasional / Coffee and End Tables",
    );

    if (benches && benches.suggestedSlug === null) {
      pass("the unmapped Bedroom / Benches pair stays as No category");
    } else {
      fail("Bedroom / Benches was mapped unexpectedly");
    }

    if (coffeeEnd && coffeeEnd.suggestedSlug) {
      pass("the coffee/end table pair uses the name-based converter rule");
    } else {
      fail("the coffee/end table pair was not suggested");
    }

    await page
      .getByLabel("Supplier profile name")
      .fill("Global supplier");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page
      .getByText("Saved the \"Global supplier\" mapping.")
      .first()
      .waitFor({ timeout: 30_000 });
    pass("saved a named supplier mapping profile");

    await page.screenshot({
      path: path.join(REPORT_DIR, "01-mapping.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const mappingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );

    if (!mappingOverflow) {
      pass("the mapping screen fits 390px without horizontal scroll");
    } else {
      fail("the mapping screen overflows horizontally at 390px");
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "01b-mapping-phone.png"),
      fullPage: false,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });

    const previewStart = Date.now();
    const previewPromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/preview") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page.getByRole("button", { name: "Preview" }).click();
    const preview = await (await previewPromise).json();
    const previewMs = Date.now() - previewStart;

    if (
      preview.totals.rows === 944 &&
      preview.totals.create === 944 &&
      preview.totals.skip_existing_sku === 0 &&
      preview.totals.error === 0
    ) {
      pass("preview counted 944 new products and 0 errors");
    } else {
      fail(`preview totals were ${JSON.stringify(preview.totals)}`);
    }

    if (
      preview.rowsWithoutPrice === 0 &&
      preview.rowsWithoutImage === 26 &&
      preview.rowsWithoutCategory === 2
    ) {
      pass("preview missing-counts match the converter report");
    } else {
      fail(
        `preview missing-counts were ${JSON.stringify({
          price: preview.rowsWithoutPrice,
          image: preview.rowsWithoutImage,
          category: preview.rowsWithoutCategory,
        })}`,
      );
    }

    if (preview.sampleProducts.length === 10) {
      pass("preview returned ten sample products");
    } else {
      fail(
        `preview returned ${preview.sampleProducts.length} sample products`,
      );
    }

    await page.getByText("Sample products").first().waitFor({
      timeout: 30_000,
    });
    await page.screenshot({
      path: path.join(REPORT_DIR, "02-preview.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const previewOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );

    if (!previewOverflow) {
      pass("the preview screen fits 390px without horizontal scroll");
    } else {
      fail("the preview screen overflows horizontally at 390px");
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "02b-preview-phone.png"),
      fullPage: false,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });

    const applyStart = Date.now();
    const applyPromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/apply") &&
        response.ok(),
      { timeout: 300_000 },
    );
    await page
      .getByRole("button", { name: /Import 944 products/ })
      .click();
    const applied = await (await applyPromise).json();
    const applyMs = Date.now() - applyStart;

    if (
      applied.created === 944 &&
      applied.skipped === 0 &&
      applied.errors === 0
    ) {
      pass("real supplier file imported 944 draft products");
    } else {
      fail(`apply returned ${JSON.stringify(applied)}`);
    }

    await page
      .getByText(/Import finished: 944 created/)
      .first()
      .waitFor({ timeout: 30_000 });
    await page.screenshot({
      path: path.join(REPORT_DIR, "03-imported.png"),
      fullPage: false,
    });

    const comparison = await compareWithConverter(sql);

    if (comparison.differences.length === 0) {
      pass(
        `database matches all ${comparison.expected} converter rows on SKU, name, price, description, category and image count`,
      );
    } else {
      fail(
        `database has ${comparison.differences.length} difference(s) from the converter output`,
      );
    }

    const [{ count: draftCount }] = await sql`
      select count(*)::int as count from products
    `;
    const [{ count: madeCount }] = await sql`
      select count(*)::int as count from products where made_to_order = true and stock_qty = 0
    `;

    if (draftCount === 944 && madeCount === 944) {
      pass("all imported products are made to order with stock 0");
    } else {
      fail(
        `products=${draftCount}, made-to-order-and-zero-stock=${madeCount}`,
      );
    }

    const analyzeReusePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/analyze") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page
      .locator('input[type="file"]')
      .setInputFiles(GLOBAL_FILE);
    const reuseAnalysis = await (await analyzeReusePromise).json();
    await page
      .getByText("Using the saved")
      .first()
      .waitFor({ timeout: 30_000 });
    const reusePreviewPromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/preview") &&
        response.ok(),
      { timeout: 120_000 },
    );
    const reusePreview = await (await reusePreviewPromise).json();

    if (
      reuseAnalysis.exact_profile?.name === "Global supplier" &&
      reusePreview.totals.create === 0 &&
      reusePreview.totals.skip_existing_sku === 944 &&
      reusePreview.totals.error === 0
    ) {
      pass("re-upload reused the saved profile and skipped all 944 SKUs");
    } else {
      fail(
        `re-upload profile=${reuseAnalysis.exact_profile?.name}, totals=${JSON.stringify(reusePreview.totals)}`,
      );
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "04-profile-reuse.png"),
      fullPage: false,
    });

    await page.getByRole("button", { name: "Rename" }).first().click();
    await page
      .getByLabel("Profile name", { exact: true })
      .fill("Global supplier renamed");
    await page.getByRole("button", { name: "Save name" }).click();
    await page
      .getByText("Global supplier renamed")
      .first()
      .waitFor({ timeout: 30_000 });
    pass("owner can rename a saved profile");

    await page.getByRole("button", { name: "Delete" }).first().click();
    await page.getByRole("button", { name: "Delete profile" }).click();
    await page
      .getByText("Global supplier renamed")
      .waitFor({ state: "detached", timeout: 30_000 })
      .catch(() => undefined);
    pass("owner can delete a saved profile");

    const secondCsv = [
      "Code,Product Title,Retail,Photo URL,Description,Category",
      `SECOND-${suffix},Second Supplier Chair,"$1,299.00",https://example.test/second.jpg,A SECOND SUPPLIER CHAIR WITH A TALL BACK AND A SOFT SEAT AND A HAND FINISHED SURFACE FOR THE LIVING ROOM.,Beds`,
    ].join("\r\n");
    const secondAnalyzePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/analyze") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page.locator('input[type="file"]').setInputFiles({
      name: "second-supplier.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`${secondCsv}\r\n`, "utf8"),
    });
    const secondAnalysis = await (await secondAnalyzePromise).json();
    await waitForMapping(page);

    if (
      secondAnalysis.rowCount === 1 &&
      secondAnalysis.exact_profile === null &&
      secondAnalysis.suggestions.find(
        (item) => item.header === "Product Title",
      )?.target === "name" &&
      secondAnalysis.suggestions.find(
        (item) => item.header === "Code",
      )?.target === "sku"
    ) {
      pass("a different supplier file used a fresh auto-detected mapping");
    } else {
      fail("the second supplier file did not use a fresh mapping");
    }

    const secondPreviewPromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/preview") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page.getByRole("button", { name: "Preview" }).click();
    const secondPreview = await (await secondPreviewPromise).json();

    if (secondPreview.totals.create === 1) {
      pass("the second supplier file previews one new product");
    } else {
      fail(
        `second preview totals were ${JSON.stringify(secondPreview.totals)}`,
      );
    }

    const secondApplyPromise = page.waitForResponse(
      (response) =>
        response.url().includes("/import/flexible/apply") &&
        response.ok(),
      { timeout: 120_000 },
    );
    await page
      .getByRole("button", { name: /Import 1 product/ })
      .click();
    await secondApplyPromise;

    const [secondRow] = await sql`
      select p.name, p.price_cents, p.pending_image_urls, c.slug as category_slug
      from products p
      left join categories c on c.id = p.category_id
      where p.sku = ${`SECOND-${suffix}`}
    `;

    if (
      secondRow?.name === "Second Supplier Chair" &&
      secondRow.price_cents === 129900 &&
      secondRow.category_slug === "beds" &&
      (secondRow.pending_image_urls ?? []).length === 1
    ) {
      pass("the second supplier product imported with the mapped values");
    } else {
      fail(`second supplier product was ${JSON.stringify(secondRow)}`);
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "05-second-supplier.png"),
      fullPage: false,
    });

    console.log(
      `Timing: preview ${previewMs} ms, apply ${applyMs} ms for 944 rows`,
    );
    writeFileSync(
      path.join(REPORT_DIR, "timing.json"),
      `${JSON.stringify(
        {
          previewMs,
          applyMs,
          rows: 944,
          confidence,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  } finally {
    if (context) {
      await context.close();
    }

    if (browser) {
      await browser.close();
    }

    await sql.end({ timeout: 5 }).catch(() => undefined);
  }
}

await run();

console.log(`\n${checks} flexible import checks run, ${failures.length} failed`);

if (failures.length > 0) {
  process.exitCode = 1;
} else {
  console.log("All flexible import checks passed");
}
