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

async function focalValues(locator) {
  return locator.evaluate((element) => ({
    x: Number(element.getAttribute("data-focal-x")),
    y: Number(element.getAttribute("data-focal-y")),
  }));
}

async function waitForImageReady(page) {
  await page.waitForFunction(
    () =>
      document
        .querySelector('[role="slider"][aria-label="Photo position"]')
        ?.getAttribute("data-image-ready") === "true",
    { timeout: 30_000 },
  );
}

async function dragWithMouse(page, locator, deltaX, deltaY) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error("Could not measure the drag area.");
  }

  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();

  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(
      startX + (deltaX * step) / 6,
      startY + (deltaY * step) / 6,
      { steps: 1 },
    );
  }

  await page.mouse.up();
}

async function dragWithTouch(page, locator, deltaX, deltaY) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error("Could not measure the drag area.");
  }

  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);

  try {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: startX, y: startY }],
    });

    for (let step = 1; step <= 6; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          {
            x: startX + (deltaX * step) / 6,
            y: startY + (deltaY * step) / 6,
          },
        ],
      });
      await page.waitForTimeout(16);
    }

    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await cdp.detach();
  }
}

async function openRoomEditor(page, title) {
  const contentResponse = page
    .waitForResponse(
      (response) =>
        response.url().includes("/api/admin-proxy/admin/content") &&
        response.ok(),
      { timeout: 30_000 },
    )
    .catch(() => null);

  await page.goto(`${BASE_URL}/admin/content`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  await contentResponse;
  await page.getByRole("tab", { name: "Shop by room" }).click();
  await page
    .getByText(/of 8 room tiles live/)
    .first()
    .waitFor({ timeout: 30_000 });
  const row = page
    .locator("div")
    .filter({ hasText: title })
    .filter({ has: page.getByRole("button", { name: "Edit" }) })
    .last();
  await row.getByRole("button", { name: "Edit" }).click();
  const slider = page
    .locator('[role="slider"][aria-label="Photo position"]')
    .first();
  await slider.waitFor({ timeout: 30_000 });
  await waitForImageReady(page);
  return slider;
}

async function measureEditorDialog(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector(".zf-admin-dialog[role='dialog']");
    const body = dialog?.querySelector(".zf-admin-dialog__body");
    const save = Array.from(
      dialog?.querySelectorAll("button") ?? [],
    ).find(
      (button) => button.textContent?.trim() === "Save room tile",
    );
    const dialogRect = dialog?.getBoundingClientRect();
    const saveRect = save?.getBoundingClientRect();
    const bodyStyle = body ? getComputedStyle(body) : null;
    const before = body?.scrollTop ?? 0;

    if (body) {
      body.scrollTop = before + 40;
    }

    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dialogHeight: dialogRect?.height ?? 0,
      dialogScrollWidth: dialog?.scrollWidth ?? 0,
      dialogClientWidth: dialog?.clientWidth ?? 0,
      pageScrollWidth: document.documentElement.scrollWidth,
      pageClientWidth: document.documentElement.clientWidth,
      bodyScrollHeight: body?.scrollHeight ?? 0,
      bodyClientHeight: body?.clientHeight ?? 0,
      bodyScrolledTo: body?.scrollTop ?? 0,
      bodyScrollBefore: before,
      bodyOverflowY: bodyStyle?.overflowY ?? "",
      bodyOverscroll: bodyStyle?.overscrollBehavior ?? "",
      saveTop: saveRect?.top ?? null,
      saveBottom: saveRect?.bottom ?? null,
    };
  });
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

    const productPage = await waitForHtml(
      `/p/${catalog.product.slug}`,
      /zf-image--contain/i,
      30_000,
    );

    if (/zf-image--contain/i.test(productPage.body)) {
      pass("product gallery renders photos with contain");
    } else {
      fail("product gallery did not render photos with contain");
    }

    if (!hasObjectPosition(productPage.body, 20, 80)) {
      pass("product gallery does not crop with the stored focal point");
    } else {
      fail("product gallery still crops with the stored focal point");
    }

    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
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
      const contentResponse = page
        .waitForResponse(
          (response) =>
            response.url().includes("/api/admin-proxy/admin/content") &&
            response.ok(),
          { timeout: 30_000 },
        )
        .catch(() => null);

      await page.goto(`${BASE_URL}/admin/content`, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await contentResponse;
      await page.getByRole("tab", { name: "FAQ" }).click();
      await page
        .getByText(/of 20 FAQs live/)
        .first()
        .waitFor({ timeout: 30_000 });
      await page.getByText(faq.title).first().waitFor({ timeout: 30_000 });

      if ((await page.getByText("No photo").count()) === 0) {
        pass("FAQ list does not show a No photo box");
      } else {
        fail("FAQ list still shows a No photo box");
      }

      await page.getByRole("tab", { name: "Info cards" }).click();
      await page
        .getByText(/of 6 info cards live/)
        .first()
        .waitFor({ timeout: 30_000 });
      await page.getByText(infoCard.title).first().waitFor({ timeout: 30_000 });

      if ((await page.getByText("No photo").count()) === 0) {
        pass("info card list does not show a No photo box");
      } else {
        fail("info card list still shows a No photo box");
      }

      await page.getByRole("tab", { name: "Shop by room" }).click();
      await page
        .getByText(/of 8 room tiles live/)
        .first()
        .waitFor({ timeout: 30_000 });
      const roomRow = page
        .locator("div")
        .filter({ hasText: room.title })
        .filter({ has: page.getByRole("button", { name: "Edit" }) })
        .last();
      await roomRow.getByRole("button", { name: "Edit" }).click();
      const slider = page
        .locator('[role="slider"][aria-label="Photo position"]')
        .first();
      await slider.waitFor({ timeout: 30_000 });
      await waitForImageReady(page);
      await page
        .getByText("Drag the photo to choose what stays visible.")
        .first()
        .waitFor({ timeout: 30_000 });

      const desktopSwitch = page
        .getByRole("button", { name: "Desktop", exact: true })
        .first();
      const phoneSwitch = page
        .getByRole("button", { name: "Phone", exact: true })
        .first();

      if (
        (await desktopSwitch.count()) === 1 &&
        (await phoneSwitch.count()) === 1
      ) {
        pass("content focus editor has a Desktop/Phone switch");
      } else {
        fail("content focus editor is missing its Desktop/Phone switch");
      }

      const contentLayout = await page.evaluate(() => {
        const reset = Array.from(
          document.querySelectorAll("button"),
        ).find((button) => button.textContent?.includes("Reset to center"));
        const switches = Array.from(
          document.querySelectorAll("button"),
        ).filter((button) => {
          const text = button.textContent?.trim();

          return text === "Desktop" || text === "Phone";
        });

        return {
          overflow:
            document.documentElement.scrollWidth > window.innerWidth,
          resetHeight: reset ? reset.getBoundingClientRect().height : 0,
          switchHeights: switches.map(
            (button) => button.getBoundingClientRect().height,
          ),
          rangeCount: document.querySelectorAll(
            'input[type="range"]',
          ).length,
        };
      });

      if (!contentLayout.overflow) {
        pass("content focus editor fits 390px without horizontal scroll");
      } else {
        fail("content focus editor overflows horizontally at 390px");
      }

      if (contentLayout.rangeCount === 0) {
        pass("content focus editor has no sliders");
      } else {
        fail("content focus editor still has sliders");
      }

      if (
        contentLayout.resetHeight >= 44 &&
        contentLayout.switchHeights.every((height) => height >= 44)
      ) {
        pass("content focus editor controls are at least 44px tall");
      } else {
        fail(
          `content focus editor controls are undersized: switches ${JSON.stringify(
            contentLayout.switchHeights,
          )}, reset ${contentLayout.resetHeight}`,
        );
      }

      const beforeDrag = await focalValues(slider);
      const scrollBeforeDrag = await page.evaluate(() => ({
        x: window.scrollX,
        y: window.scrollY,
      }));

      await dragWithMouse(page, slider, -15, 0);
      await page.waitForTimeout(450);

      const afterDrag = await focalValues(slider);
      const scrollAfterDrag = await page.evaluate(() => ({
        x: window.scrollX,
        y: window.scrollY,
      }));

      if (
        afterDrag.x > beforeDrag.x &&
        afterDrag.x >= 0 &&
        afterDrag.x <= 100 &&
        afterDrag.y === beforeDrag.y
      ) {
        pass("mouse drag changes the focal point");
      } else {
        fail(
          `mouse drag produced unexpected focal values: ${JSON.stringify(
            beforeDrag,
          )} to ${JSON.stringify(afterDrag)}`,
        );
      }

      if (
        scrollBeforeDrag.x === scrollAfterDrag.x &&
        scrollBeforeDrag.y === scrollAfterDrag.y
      ) {
        pass("page does not scroll during mouse drag");
      } else {
        fail("page scrolled during mouse drag");
      }

      const liveText = await page
        .locator('.sr-only[aria-live="polite"]')
        .first()
        .textContent();

      if (liveText?.includes("Photo position")) {
        pass("focus change is announced to screen readers");
      } else {
        fail("focus change was not announced to screen readers");
      }

      await page.getByRole("button", { name: "Reset to center" }).click();
      const resetValues = await focalValues(slider);

      if (resetValues.x === 50 && resetValues.y === 50) {
        pass("Reset to center restores 50/50");
      } else {
        fail(
          `Reset to center produced ${JSON.stringify(resetValues)} instead of 50/50`,
        );
      }

      await slider.focus();
      await page.keyboard.press("ArrowRight");
      const arrowValues = await focalValues(slider);

      if (arrowValues.x === 52 && arrowValues.y === 50) {
        pass("arrow keys move the focal point by 2");
      } else {
        fail(
          `arrow key produced ${JSON.stringify(arrowValues)} instead of 52/50`,
        );
      }

      await page.keyboard.press("Shift+ArrowRight");
      const shiftArrowValues = await focalValues(slider);

      if (shiftArrowValues.x === 62 && shiftArrowValues.y === 50) {
        pass("shift arrow keys move the focal point by 10");
      } else {
        fail(
          `shift arrow key produced ${JSON.stringify(
            shiftArrowValues,
          )} instead of 62/50`,
        );
      }

      const savedValues = await focalValues(slider);

      await page
        .getByRole("button", { name: "Save room tile" })
        .click();
      await page
        .getByText("Room tile saved.")
        .first()
        .waitFor({ timeout: 30_000 });
      pass("mouse position saved with the existing form save");

      const publicContentAfterMouse = await publicJson(
        "/api/public/content/home",
      );
      const savedRoom = (publicContentAfterMouse.room_tile ?? []).find(
        (block) => block.id === room.id,
      );

      if (
        savedRoom?.focal_x === savedValues.x &&
        savedRoom?.focal_y === savedValues.y
      ) {
        pass("public API returns the mouse-dragged focal values");
      } else {
        fail("public API did not return the mouse-dragged focal values");
      }

      const homeAfterMouse = await waitForHtml(
        "/",
        new RegExp(
          `object-position:\\s*${savedValues.x}%\\s+${savedValues.y}%`,
          "i",
        ),
        150_000,
      );

      if (
        hasObjectPosition(
          homeAfterMouse.body,
          savedValues.x,
          savedValues.y,
        )
      ) {
        pass(
          "room tile object-position after mouse save appears in storefront HTML",
        );
      } else {
        fail(
          "room tile object-position after mouse save did not appear in storefront HTML",
        );
      }

      await page.goto(`${BASE_URL}/admin/products/${catalog.product.id}`, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await page
        .getByText("Product photos are always shown in full.")
        .first()
        .waitFor({ timeout: 30_000 });
      await page
        .locator("[data-photo-preview]")
        .first()
        .waitFor({ timeout: 30_000 });

      const cardSwitch = page
        .getByRole("button", { name: "Card", exact: true })
        .first();
      const gallerySwitch = page
        .getByRole("button", { name: "Gallery", exact: true })
        .first();
      const productSliders = page.locator(
        '[role="slider"][aria-label="Photo position"]',
      );
      const productFocusWindows = page.locator("[data-focus-window]");
      const productRanges = page.locator('input[type="range"]');

      if (
        (await cardSwitch.count()) === 1 &&
        (await gallerySwitch.count()) === 1 &&
        (await productSliders.count()) === 0 &&
        (await productFocusWindows.count()) === 0 &&
        (await productRanges.count()) === 0
      ) {
        pass("product photo editor shows the full photo with no drag window");
      } else {
        fail("product photo editor still offers a drag focus window");
      }

      const ratioBefore = await page
        .locator("[data-photo-preview]")
        .first()
        .getAttribute("data-photo-frame-ratio");
      await gallerySwitch.click();
      const ratioAfter = await page
        .locator("[data-photo-preview]")
        .first()
        .getAttribute("data-photo-frame-ratio");

      if (ratioBefore === "4 / 5" && ratioAfter === "4 / 3") {
        pass("product photo preview switches Card/Gallery shapes");
      } else {
        fail(
          `product preview shape switch produced ${ratioBefore} then ${ratioAfter}`,
        );
      }

      const productOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );

      if (!productOverflow) {
        pass("product photo focus editor fits 390px without horizontal scroll");
      } else {
        fail("product photo focus editor overflows horizontally at 390px");
      }

      const dialogSizes = [
        { label: "1366x768", width: 1366, height: 768 },
        { label: "1366x600", width: 1366, height: 600 },
        { label: "1024x600", width: 1024, height: 600 },
        { label: "390x700", width: 390, height: 700 },
        { label: "200 percent zoom (683x384)", width: 683, height: 384 },
      ];

      for (const size of dialogSizes) {
        await page.setViewportSize({
          width: size.width,
          height: size.height,
        });
        const sizeSlider = await openRoomEditor(page, room.title);
        const metrics = await measureEditorDialog(page);
        const fits =
          metrics.dialogHeight <= metrics.viewportHeight + 1;
        const noHorizontal =
          metrics.pageScrollWidth <= metrics.pageClientWidth + 1 &&
          metrics.dialogScrollWidth <= metrics.dialogClientWidth + 1;
        const bodyScrolls =
          (metrics.bodyOverflowY === "auto" ||
            metrics.bodyOverflowY === "scroll") &&
          metrics.bodyScrollHeight > metrics.bodyClientHeight + 1 &&
          metrics.bodyScrolledTo > metrics.bodyScrollBefore;
        const saveVisible =
          metrics.saveTop !== null &&
          metrics.saveBottom !== null &&
          metrics.saveTop >= -1 &&
          metrics.saveBottom <= metrics.viewportHeight + 1;

        if (fits) {
          pass(
            `${size.label}: dialog height ${Math.round(
              metrics.dialogHeight,
            )}px fits viewport ${metrics.viewportHeight}px`,
          );
        } else {
          fail(
            `${size.label}: dialog height ${Math.round(
              metrics.dialogHeight,
            )}px exceeds viewport ${metrics.viewportHeight}px`,
          );
        }

        if (bodyScrolls) {
          pass(`${size.label}: dialog body scrolls`);
        } else {
          fail(
            `${size.label}: dialog body did not scroll (overflow ${metrics.bodyOverflowY}, ${metrics.bodyScrollHeight}/${metrics.bodyClientHeight})`,
          );
        }

        if (saveVisible) {
          pass(`${size.label}: Save button visible without page scroll`);
        } else {
          fail(
            `${size.label}: Save button is not visible (top ${metrics.saveTop}, bottom ${metrics.saveBottom})`,
          );
        }

        if (noHorizontal) {
          pass(`${size.label}: no horizontal scroll`);
        } else {
          fail(
            `${size.label}: horizontal scroll (page ${metrics.pageScrollWidth}/${metrics.pageClientWidth}, dialog ${metrics.dialogScrollWidth}/${metrics.dialogClientWidth})`,
          );
        }

        const sizeBefore = await focalValues(sizeSlider);
        await dragWithMouse(page, sizeSlider, -15, 0);
        await page.waitForTimeout(350);
        const sizeAfter = await focalValues(sizeSlider);

        if (
          sizeAfter.x > sizeBefore.x &&
          sizeAfter.x >= 0 &&
          sizeAfter.x <= 100 &&
          sizeAfter.y === sizeBefore.y
        ) {
          pass(`${size.label}: mouse drag changes the focal point`);
        } else {
          fail(
            `${size.label}: mouse drag produced ${JSON.stringify(
              sizeBefore,
            )} to ${JSON.stringify(sizeAfter)}`,
          );
        }

        await page
          .getByRole("button", { name: "Close", exact: true })
          .first()
          .click();
        await page.waitForTimeout(200);
      }
    } finally {
      await context.close();
    }

    const touchContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });

    try {
      await touchContext.addCookies([
        {
          name: "zf_admin_session",
          value: ADMIN_TOKEN,
          url: BASE_URL,
          httpOnly: true,
          sameSite: "Lax",
          secure: BASE_URL.startsWith("https://"),
        },
      ]);

      const page = await touchContext.newPage();
      const slider = await openRoomEditor(page, room.title);
      const beforeTouch = await focalValues(slider);
      const scrollBeforeTouch = await page.evaluate(() => ({
        x: window.scrollX,
        y: window.scrollY,
      }));
      let touchError = null;

      try {
        await dragWithTouch(page, slider, 15, 0);
        await page.waitForTimeout(450);
      } catch (error) {
        touchError = error;
      }

      if (touchError) {
        fail(
          `emulated touch drag could not be simulated: ${
            touchError instanceof Error ? touchError.message : touchError
          }`,
        );
      } else {
        const afterTouch = await focalValues(slider);
        const scrollAfterTouch = await page.evaluate(() => ({
          x: window.scrollX,
          y: window.scrollY,
        }));

        if (
          afterTouch.x < beforeTouch.x &&
          afterTouch.x >= 0 &&
          afterTouch.x <= 100 &&
          afterTouch.y === beforeTouch.y
        ) {
          pass("touch drag changes the focal point");
        } else {
          fail(
            `touch drag produced unexpected focal values: ${JSON.stringify(
              beforeTouch,
            )} to ${JSON.stringify(afterTouch)}`,
          );
        }

        if (
          scrollBeforeTouch.x === scrollAfterTouch.x &&
          scrollBeforeTouch.y === scrollAfterTouch.y
        ) {
          pass("page does not scroll during touch drag");
        } else {
          fail("page scrolled during touch drag");
        }

        const touchValues = afterTouch;

        await page
          .getByRole("button", { name: "Save room tile" })
          .click();
        await page
          .getByText("Room tile saved.")
          .first()
          .waitFor({ timeout: 30_000 });
        pass("touch position saved with the existing form save");

        const publicContentAfterTouch = await publicJson(
          "/api/public/content/home",
        );
        const touchedRoom = (
          publicContentAfterTouch.room_tile ?? []
        ).find((block) => block.id === room.id);

        if (
          touchedRoom?.focal_x === touchValues.x &&
          touchedRoom?.focal_y === touchValues.y
        ) {
          pass("public API returns the touch-dragged focal values");
        } else {
          fail("public API did not return the touch-dragged focal values");
        }

        const homeAfterTouch = await waitForHtml(
          "/",
          new RegExp(
            `object-position:\\s*${touchValues.x}%\\s+${touchValues.y}%`,
            "i",
          ),
          150_000,
        );

        if (
          hasObjectPosition(
            homeAfterTouch.body,
            touchValues.x,
            touchValues.y,
          )
        ) {
          pass(
            "room tile object-position after touch save appears in storefront HTML",
          );
        } else {
          fail(
            "room tile object-position after touch save did not appear in storefront HTML",
          );
        }

        const touchOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );

        if (!touchOverflow) {
          pass("touch editor fits 390px without horizontal scroll");
        } else {
          fail("touch editor overflows horizontally at 390px");
        }
      }
    } finally {
      await touchContext.close();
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
