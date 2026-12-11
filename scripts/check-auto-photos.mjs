import http from "node:http";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  adminRequest,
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
const REPORT_DIR = path.join(REPO_ROOT, "reports", "2026-12-11-auto-photos");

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cookieHeader() {
  return `zf_admin_session=${ADMIN_TOKEN}`;
}

async function adminJson(method, requestPath, data) {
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

async function importCsv(csvBuffer) {
  const previewForm = new FormData();
  previewForm.append(
    "file",
    new Blob([csvBuffer], { type: "text/csv" }),
    "auto-photos.csv",
  );
  const previewResponse = await fetch(
    `${BASE_URL}/api/admin-proxy/admin/products/import/preview`,
    {
      method: "POST",
      headers: { cookie: cookieHeader() },
      body: previewForm,
      cache: "no-store",
    },
  );
  const preview = await previewResponse.json();

  if (!previewResponse.ok) {
    throw new Error(
      `preview returned ${previewResponse.status}: ${JSON.stringify(preview)}`,
    );
  }

  const applyForm = new FormData();
  applyForm.append(
    "file",
    new Blob([csvBuffer], { type: "text/csv" }),
    "auto-photos.csv",
  );
  applyForm.append("preview_token", preview.preview_token);
  const applyResponse = await fetch(
    `${BASE_URL}/api/admin-proxy/admin/products/import/apply`,
    {
      method: "POST",
      headers: { cookie: cookieHeader() },
      body: applyForm,
      cache: "no-store",
    },
  );
  const applied = await applyResponse.json();

  if (!applyResponse.ok) {
    throw new Error(
      `apply returned ${applyResponse.status}: ${JSON.stringify(applied)}`,
    );
  }

  return { preview, applied };
}

async function productsFor(prefix) {
  const result = await adminJson(
    "GET",
    `/api/admin-proxy/admin/products?search=${encodeURIComponent(prefix)}&page_size=50`,
  );

  if (result.status !== 200) {
    throw new Error(`product list returned ${result.status}`);
  }

  return result.data.items;
}

async function productDetail(id) {
  const result = await adminJson(
    "GET",
    `/api/admin-proxy/admin/products/${id}`,
  );

  if (result.status !== 200) {
    throw new Error(`product detail returned ${result.status}`);
  }

  return result.data;
}

async function waitForJobIdle(label, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;

  while (Date.now() < deadline) {
    const status = await adminJson(
      "GET",
      "/api/admin-proxy/admin/products/photos",
    );

    if (status.status !== 200) {
      throw new Error(
        `${label}: photo status returned ${status.status}`,
      );
    }

    last = status.data;

    if (!last.job.running) {
      return last;
    }

    await sleep(500);
  }

  throw new Error(`${label}: job did not finish in time`);
}

async function run() {
  if (!ADMIN_TOKEN) {
    fail("auto photos needs an admin session");
    return;
  }

  mkdirSync(REPORT_DIR, { recursive: true });

  const pngA = await sharp({
    create: {
      width: 320,
      height: 480,
      channels: 3,
      background: { r: 196, g: 72, b: 48 },
    },
  })
    .png()
    .toBuffer();
  const pngB = await sharp({
    create: {
      width: 480,
      height: 320,
      channels: 3,
      background: { r: 36, g: 108, b: 190 },
    },
  })
    .png()
    .toBuffer();
  const pngC = await sharp({
    create: {
      width: 300,
      height: 300,
      channels: 3,
      background: { r: 60, g: 150, b: 90 },
    },
  })
    .png()
    .toBuffer();
  let flakyHits = 0;
  const hits = new Map();

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    hits.set(url.pathname, (hits.get(url.pathname) ?? 0) + 1);

    if (url.pathname === "/slow.png") {
      setTimeout(() => {
        if (!response.destroyed) {
          response.writeHead(200, { "content-type": "image/png" });
          response.end(pngA);
        }
      }, 8000);
      return;
    }

    if (url.pathname === "/photo-new.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(pngB);
      return;
    }

    if (url.pathname === "/flaky.png") {
      flakyHits += 1;

      if (flakyHits <= 3) {
        response.writeHead(503, { "content-type": "text/plain" });
        response.end("try later");
        return;
      }

      response.writeHead(200, { "content-type": "image/png" });
      response.end(pngC);
      return;
    }

    if (url.pathname === "/html") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<html>not an image</html>");
      return;
    }

    response.writeHead(404, { "content-type": "text/plain" });
    response.end("missing");
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const localBase = `http://127.0.0.1:${port}`;
  const suffix = uniqueSuffix();
  const prefix = `autophoto-${suffix}`;
  const skus = {
    slow: `${prefix}-SLOW`,
    html: `${prefix}-HTML`,
    flaky: `${prefix}-FLAKY`,
    missing: `${prefix}-MISSING`,
    fresh: `${prefix}-NEW`,
  };
  const names = {
    slow: `Auto photo slow ${suffix}`,
    html: `Auto photo html ${suffix}`,
    flaky: `Auto photo flaky ${suffix}`,
    missing: `Auto photo missing ${suffix}`,
    fresh: `Auto photo new ${suffix}`,
  };
  let browser = null;
  let context = null;
  const createdIds = [];

  try {
    const csv = [
      "sku,name,image_urls",
      `${skus.slow},${names.slow},${localBase}/slow.png`,
      `${skus.html},${names.html},${localBase}/html`,
      `${skus.flaky},${names.flaky},${localBase}/flaky.png`,
      `${skus.missing},${names.missing},${localBase}/missing.png`,
    ].join("\r\n");

    browser = await chromium.launch();
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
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
    await page.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page
      .getByRole("heading", { name: "Products" })
      .first()
      .waitFor({ timeout: 30_000 });

    const first = await importCsv(Buffer.from(csv, "utf8"));

    if (first.preview.totals.create === 4 && first.preview.totals.error === 0) {
      pass("local CSV preview creates four products");
    } else {
      fail(`CSV preview totals were ${JSON.stringify(first.preview.totals)}`);
    }

    if (
      first.applied.created === 4 &&
      first.applied.pending_images === 4
    ) {
      pass("import apply created four products with pending photo URLs");
    } else {
      fail(
        `import apply returned ${JSON.stringify({
          created: first.applied.created,
          pending: first.applied.pending_images,
        })}`,
      );
    }

    if (first.applied.photo_download_started === true) {
      pass("the photo job starts automatically after import");
    } else {
      fail("the photo job did not start automatically after import");
    }

    const secondStart = await adminJson(
      "POST",
      "/api/admin-proxy/admin/products/photos/start",
    );

    if (secondStart.status === 409) {
      pass("a second start while running is refused with 409");
    } else {
      fail(`a second start while running returned ${secondStart.status}`);
    }

    await page.goto(
      `${BASE_URL}/admin/products?search=${encodeURIComponent(prefix)}`,
      { waitUntil: "domcontentloaded", timeout: 60_000 },
    );
    const progress = page.getByRole("progressbar", {
      name: "Photo download progress",
    });
    let progressSeen = true;

    try {
      await progress.waitFor({ state: "visible", timeout: 15_000 });
    } catch {
      progressSeen = false;
    }

    if (progressSeen) {
      pass("the admin panel shows a progress bar while the job runs");
    } else {
      fail("the admin panel did not show a progress bar while running");
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );

    if (!overflow) {
      pass("the Photos panel fits 390px without horizontal scroll");
    } else {
      fail("the Photos panel overflows horizontally at 390px");
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "01-photos-panel-running.png"),
      fullPage: false,
    });

    const afterFirst = await waitForJobIdle("first import");

    if (afterFirst.products_with_photos >= 1) {
      pass("at least one product photo was downloaded by the job");
    } else {
      fail("no product photos were downloaded by the job");
    }

    if (afterFirst.products_waiting === 0) {
      pass("no products are left waiting after the first job");
    } else {
      fail(
        `${afterFirst.products_waiting} products are still waiting after the first job`,
      );
    }

    const reasons = afterFirst.failures_by_reason;

    if (
      reasons.not_an_image === 1 &&
      reasons.not_found === 1 &&
      reasons.other === 1
    ) {
      pass("failures are persisted by reason (not_an_image, not_found, other)");
    } else {
      fail(`failure counts were ${JSON.stringify(reasons)}`);
    }

    const failedList = await adminJson(
      "GET",
      "/api/admin-proxy/admin/products/photos/failed",
    );
    const failedText = JSON.stringify(failedList.data ?? {});

    if (
      failedList.status === 200 &&
      failedText.includes(names.html) &&
      failedText.includes(names.missing) &&
      failedText.includes(names.flaky)
    ) {
      pass("the failed list names each failed product");
    } else {
      fail("the failed list is missing failed products");
    }

    if (
      !failedText.includes(localBase) &&
      !failedText.includes("http://") &&
      !failedText.includes("https://")
    ) {
      pass("the failed list does not expose pending image URLs");
    } else {
      fail("the failed list exposed a pending image URL");
    }

    const failedBySku = new Map(
      (failedList.data?.items ?? []).map((item) => [item.sku, item]),
    );

    if (
      failedBySku.get(skus.html)?.reason === "not_an_image" &&
      failedBySku.get(skus.missing)?.reason === "not_found" &&
      failedBySku.get(skus.flaky)?.reason === "other" &&
      failedBySku.get(skus.flaky)?.retriable === true &&
      failedBySku.get(skus.html)?.retriable === false &&
      failedBySku.get(skus.missing)?.retriable === false
    ) {
      pass("failed reasons and retriable flags are correct");
    } else {
      fail("failed reasons or retriable flags were incorrect");
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("Photos", { exact: true }).first().waitFor({
      timeout: 30_000,
    });
    await page.screenshot({
      path: path.join(REPORT_DIR, "02-photos-panel-idle.png"),
      fullPage: false,
    });

    const retry = await adminJson(
      "POST",
      "/api/admin-proxy/admin/products/photos/retry",
    );

    if (retry.status === 202 && retry.data?.retried === 1) {
      pass("Retry failed only selects the retriable photo failure");
    } else {
      fail(
        `Retry failed returned ${retry.status} with retried ${retry.data?.retried}`,
      );
    }

    const afterRetry = await waitForJobIdle("retry");

    if (
      afterRetry.failures_by_reason.not_an_image === 1 &&
      afterRetry.failures_by_reason.not_found === 1 &&
      afterRetry.failures_by_reason.other === undefined &&
      afterRetry.products_with_photos >= 2
    ) {
      pass("the retriable failure downloaded while permanent failures stayed");
    } else {
      fail(
        `after retry the status was ${JSON.stringify({
          reasons: afterRetry.failures_by_reason,
          photos: afterRetry.products_with_photos,
        })}`,
      );
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("Photos", { exact: true }).first().waitFor({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "View failed photos" }).click();
    await page.getByRole("heading", { name: "Failed photos" }).waitFor({
      timeout: 15_000,
    });
    const failedDialog = page.getByRole("dialog");
    await failedDialog
      .getByText(names.html)
      .waitFor({ timeout: 15_000 })
      .catch(() => undefined);

    const dialogText = await failedDialog
      .innerText()
      .catch(() => "");

    if (
      dialogText.includes(names.html) &&
      dialogText.includes(names.missing) &&
      !dialogText.includes(names.flaky)
    ) {
      pass("the failed dialog lists permanent failures only");
    } else {
      fail(
        `the failed dialog did not list the expected failures: ${dialogText.slice(
          0,
          300,
        )}`,
      );
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "03-failed-photos.png"),
      fullPage: false,
    });
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close" })
      .first()
      .click();

    const firstProducts = await productsFor(prefix);
    const bySku = new Map(
      firstProducts.map((product) => [product.sku, product]),
    );
    for (const product of firstProducts) {
      createdIds.push(product.id);
    }

    const imageCounts = {};

    for (const [key, sku] of Object.entries(skus)) {
      if (key === "fresh") {
        continue;
      }

      const product = bySku.get(sku);

      if (!product) {
        fail(`product ${sku} was not returned by the admin list`);
        continue;
      }

      const detail = await productDetail(product.id);
      imageCounts[key] = detail.images.length;
    }

    if (
      imageCounts.slow === 1 &&
      imageCounts.flaky === 1 &&
      imageCounts.html === 0 &&
      imageCounts.missing === 0
    ) {
      pass("each successful product has exactly one photo and failures have none");
    } else {
      fail(`image counts were ${JSON.stringify(imageCounts)}`);
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "04-admin-list-photos.png"),
      fullPage: false,
    });

    const secondCsv = [
      "sku,name,image_urls",
      `${skus.fresh},${names.fresh},${localBase}/photo-new.png`,
    ].join("\r\n");
    const second = await importCsv(Buffer.from(secondCsv, "utf8"));

    if (
      second.applied.created === 1 &&
      second.applied.pending_images === 1 &&
      second.applied.photo_download_started === true
    ) {
      pass("a second import starts one new photo job");
    } else {
      fail(
        `second import returned ${JSON.stringify({
          created: second.applied.created,
          pending: second.applied.pending_images,
          started: second.applied.photo_download_started,
        })}`,
      );
    }

    const afterSecond = await waitForJobIdle("second import");
    const allProducts = await productsFor(prefix);
    const allBySku = new Map(
      allProducts.map((product) => [product.sku, product]),
    );
    const fresh = allBySku.get(skus.fresh);

    if (!fresh) {
      fail("the second import product was not returned by the admin list");
    } else {
      createdIds.push(fresh.id);
      const freshDetail = await productDetail(fresh.id);
      const slowDetail = await productDetail(allBySku.get(skus.slow).id);
      const flakyDetail = await productDetail(allBySku.get(skus.flaky).id);

      if (
        freshDetail.images.length === 1 &&
        slowDetail.images.length === 1 &&
        flakyDetail.images.length === 1 &&
        afterSecond.products_with_photos >= 3
      ) {
        pass("the second import added only the new product photo");
      } else {
        fail(
          `second import image counts were ${JSON.stringify({
            fresh: freshDetail.images.length,
            slow: slowDetail.images.length,
            flaky: flakyDetail.images.length,
            photos: afterSecond.products_with_photos,
          })}`,
        );
      }
    }

    await page.goto(
      `${BASE_URL}/admin/products?search=${encodeURIComponent(prefix)}`,
      { waitUntil: "domcontentloaded", timeout: 60_000 },
    );
    await page.getByText(names.fresh).first().waitFor({
      timeout: 30_000,
    });
    const freshRow = page.locator("tr", { hasText: names.fresh }).first();
    const freshImage = await freshRow.locator("img").count();

    if (freshImage === 1) {
      pass("the new product photo appears on the admin product list");
    } else {
      fail("the new product photo did not appear on the admin product list");
    }

    await page.screenshot({
      path: path.join(REPORT_DIR, "05-admin-list-second-import.png"),
      fullPage: false,
    });

    if (hits.get("/slow.png") === 1) {
      pass("the slow photo was fetched once");
    } else {
      fail(`the slow photo was fetched ${hits.get("/slow.png")} times`);
    }
  } finally {
    for (const id of new Set(createdIds)) {
      await adminRequest(
        BASE_URL,
        ADMIN_TOKEN,
        "DELETE",
        `/api/admin-proxy/admin/products/${id}`,
      ).catch(() => undefined);
    }

    if (context) {
      await context.close();
    }

    if (browser) {
      await browser.close();
    }

    await new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    });
  }
}

await run();

console.log(`\n${checks} auto-photo checks run, ${failures.length} failed`);

if (failures.length > 0) {
  process.exitCode = 1;
} else {
  console.log("All auto-photo checks passed");
}
