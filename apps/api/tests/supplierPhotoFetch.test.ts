import { describe, expect, it } from "vitest";
import {
  checkSupplierPageModel,
  resolveProviderForPageUrl,
  resolveSupplierRedirectUrl,
  sanitizeNoPrices,
  validateSupplierImageUrl,
  validateSupplierPageUrl,
  type ParsedSupplierPage,
  type SupplierPhotoProvider,
} from "../src/lib/supplierPhotoProviders";
import {
  runSupplierPhotoFetchJob,
  type PhotoFetchAttachResult,
  type PhotoFetchItemOutcome,
  type PhotoFetchItemRow,
  type PhotoFetchJobRow,
  type PhotoFetchRepository,
  type PhotoFetchTarget,
  type PhotoFetchImageWriter,
  type SupplierPageBreadcrumbData,
} from "../src/lib/supplierPhotoFetch";

const PAGE_URL =
  "https://nj.homelegance.com/seat_accentchairs/swivel-chair/abc-1/";

function fixtureHtml(input: {
  model: string;
  description?: string;
  gallery?: string[];
}): string {
  const gallery = input.gallery ?? [
    "/u/HMLG/abc-1-main_l1.jpg",
    "/u/HMLG/abc-1-side_l1.jpg",
  ];
  const anchors = gallery
    .map(
      (src, index) =>
        `<a class="cloud-zoom-gallery" href="${src}"><img src="${src.replace(
          "_l1",
          "_s",
        )}" class="zoom-tiny-image" alt="Photo ${index + 1}"></a>`,
    )
    .join("");
  const description = input.description ?? "A soft chair for the living room.";
  const modelHtml = input.model
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `<!doctype html><html><head>
    <title>${modelHtml} -- Swivel Chair</title>
    <meta name="description" content="${description}">
    <script>var ignored = "<img src='/u/HMLG/script-logo.jpg'>";</script>
  </head><body>
    <header><img src="/u/HMLG/site-logo.jpg" alt="Logo"></header>
    <nav aria-label="breadcrumb"><ol class="breadcrumb">
      <li><a href="/">Home</a></li>
      <li><a href="/seat/">Seating</a></li>
      <li>${modelHtml}</li>
    </ol></nav>
    <main class="product-detail">
      <div id="picture_show_div" class="zoom-section">
        ${anchors}
        <img class="zoom-tiny-image tiny-image" src="/u/HMLG/abc-1-main_s.jpg">
      </div>
      <div class="related-products">
        <div class="gallery"><img src="/u/HMLG/related.jpg"></div>
      </div>
      <div id="product_description_div">
        <h3>Product Description</h3>
        <p>${description}</p>
        <p>Price: $999.00</p>
      </div>
    </main>
  </body></html>`;
}

function homeleganceProvider(): SupplierPhotoProvider {
  const provider = resolveProviderForPageUrl(PAGE_URL);

  if (!provider) {
    throw new Error("Homelegance provider was not registered.");
  }

  return provider;
}

describe("supplier photo providers", () => {
  it("allows only https pages and images on the supplier host", () => {
    const provider = homeleganceProvider();

    expect(validateSupplierPageUrl(PAGE_URL, provider)?.href).toBe(
      PAGE_URL,
    );
    expect(
      validateSupplierPageUrl(
        PAGE_URL.replace("https:", "http:"),
        provider,
      ),
    ).toBeNull();
    expect(
      validateSupplierPageUrl(
        "https://example.test/item/abc-1/",
        provider,
      ),
    ).toBeNull();
    expect(
      validateSupplierPageUrl(
        "https://user:pass@nj.homelegance.com/item/",
        provider,
      ),
    ).toBeNull();
    expect(
      validateSupplierImageUrl(
        "https://nj.homelegance.com/u/HMLG/abc-1.jpg",
        provider,
      )?.href,
    ).toBe("https://nj.homelegance.com/u/HMLG/abc-1.jpg");
    expect(
      validateSupplierImageUrl(
        "https://cdn.example.test/u/HMLG/abc-1.jpg",
        provider,
      ),
    ).toBeNull();
    expect(
      resolveProviderForPageUrl("https://example.test/product/abc-1/"),
    ).toBeNull();
  });

  it("rejects redirects that leave the allowed supplier host or use http", () => {
    const provider = homeleganceProvider();

    expect(
      resolveSupplierRedirectUrl(
        "/seat_accentchairs/swivel-chair/abc-1/",
        PAGE_URL,
        provider,
      )?.href,
    ).toBe(PAGE_URL);
    expect(
      resolveSupplierRedirectUrl(
        "https://other.example.test/item/",
        PAGE_URL,
        provider,
      ),
    ).toBeNull();
    expect(
      resolveSupplierRedirectUrl(
        "http://nj.homelegance.com/item/",
        PAGE_URL,
        provider,
      ),
    ).toBeNull();
  });

  it("parses the main gallery, model and description from plain HTML", () => {
    const provider = homeleganceProvider();
    const parsed = provider.parseProductPage(
      fixtureHtml({
        model: "abc-1",
        description: "A soft chair for the living room.",
      }),
      PAGE_URL,
    );
    const urls = parsed.galleryImageCandidates.flat();

    expect(parsed.blockedReason).toBeNull();
    expect(parsed.description).toContain(
      "A soft chair for the living room.",
    );
    expect(parsed.description).not.toContain("$");
    expect(urls).toEqual([
      "https://nj.homelegance.com/u/HMLG/abc-1-main_l1.jpg",
      "https://nj.homelegance.com/u/HMLG/abc-1-side_l1.jpg",
    ]);
    expect(urls.join(" ")).not.toMatch(/logo|related|script|_s\.jpg/);
    expect(checkSupplierPageModel(parsed, "ABC-1")).toEqual({
      ok: true,
    });
    expect(checkSupplierPageModel(parsed, "XYZ-9")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match SKU"),
    });
  });

  it("reads asterisks, trailing digits and other SKU symbols in full", () => {
    const provider = homeleganceProvider();

    for (const model of [
      "1326K-1EK*",
      "1337-1*9",
      "AB#12",
      "AB+12",
      "AB&12",
      "AB(12)",
      "AB/12",
      "AB_12",
      "AB.12",
      "AB@12",
    ]) {
      const parsed = provider.parseProductPage(
        fixtureHtml({ model }),
        PAGE_URL,
      );

      expect(parsed.titleLines).toContain(model);
      expect(parsed.breadcrumbLines).toContain(model);
      expect(checkSupplierPageModel(parsed, model), model).toEqual({
        ok: true,
      });
    }
  });

  it("keeps exact full-string matching for asterisk SKUs and trailing digits", () => {
    const provider = homeleganceProvider();
    const starOnly = provider.parseProductPage(
      fixtureHtml({ model: "1337-1*" }),
      PAGE_URL,
    );
    const withNine = provider.parseProductPage(
      fixtureHtml({ model: "1337-1*9" }),
      PAGE_URL,
    );
    const withFour = provider.parseProductPage(
      fixtureHtml({ model: "1337-1*4" }),
      PAGE_URL,
    );

    expect(checkSupplierPageModel(starOnly, "1337-1*")).toEqual({
      ok: true,
    });
    expect(checkSupplierPageModel(withNine, "1337-1*9")).toEqual({
      ok: true,
    });
    expect(checkSupplierPageModel(withFour, "1337-1*4")).toEqual({
      ok: true,
    });
    expect(checkSupplierPageModel(withNine, "1337-1*")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match SKU"),
    });
    expect(checkSupplierPageModel(withFour, "1337-1*")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match SKU"),
    });
    expect(checkSupplierPageModel(starOnly, "1337-1*9")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match SKU"),
    });
  });

  it("reads the last SKU from short Home > SKU breadcrumbs", () => {
    const provider = homeleganceProvider();

    for (const model of ["1326K-1EK*", "1337-1*9"]) {
      const plainHtml = `<!doctype html><html><head><title>${model}</title></head><body>
        <nav aria-label="breadcrumb">Home &gt; ${model}</nav>
        <main class="product-detail"><h1>${model}</h1></main>
      </body></html>`;
      const listHtml = `<!doctype html><html><head><title>${model}</title></head><body>
        <nav aria-label="breadcrumb"><ol class="breadcrumb">
          <li><a href="/">Home</a></li>
          <li>${model}</li>
        </ol></nav>
        <main class="product-detail"><h1>${model}</h1></main>
      </body></html>`;
      const mixedHtml = `<!doctype html><html><head><title>${model}</title></head><body>
        <nav aria-label="breadcrumb"><a href="/">Home</a> &gt; ${model}</nav>
        <main class="product-detail"><h1>${model}</h1></main>
      </body></html>`;

      for (const html of [plainHtml, listHtml, mixedHtml]) {
        const parsed = provider.parseProductPage(html, PAGE_URL);

        expect(parsed.breadcrumbLines).toEqual([model]);
        expect(checkSupplierPageModel(parsed, model)).toEqual({
          ok: true,
        });
      }
    }
  });

  it("reads a SKU from a title that also contains the product name", () => {
    const provider = homeleganceProvider();
    const html = `<!doctype html><html><head>
      <title>1337-1*9 Accent Chair</title>
    </head><body>
      <nav aria-label="breadcrumb">Home</nav>
      <main class="product-detail"><h1>1337-1*9 Accent Chair</h1></main>
    </body></html>`;
    const parsed = provider.parseProductPage(html, PAGE_URL);

    expect(checkSupplierPageModel(parsed, "1337-1*9")).toEqual({
      ok: true,
    });
    expect(checkSupplierPageModel(parsed, "1337-1*")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("does not match SKU"),
    });
  });

  it("falls back to gallery image attributes when there are no zoom links", () => {
    const provider = homeleganceProvider();
    const html = `<!doctype html><html><head><title>ATTR-1 -- Chair</title></head><body>
      <main class="product-info"><nav aria-label="breadcrumb"><ol><li>ATTR-1</li></ol></nav>
      <div class="product-gallery">
        <img data-zoom-image="/u/HMLG/full.webp" src="/u/HMLG/small.jpg" alt="Chair">
      </div></main></body></html>`;
    const parsed = provider.parseProductPage(html, PAGE_URL);

    expect(parsed.galleryImageCandidates[0][0]).toBe(
      "https://nj.homelegance.com/u/HMLG/full.webp",
    );
    expect(parsed.galleryImageCandidates.flat().join(" ")).not.toMatch(
      /related|logo|script/,
    );
  });

  it("flags login forms and removes price lines from descriptions", () => {
    const provider = homeleganceProvider();
    const parsed = provider.parseProductPage(
      `<!doctype html><html><head><title>abc-1</title></head><body>
        <main class="product-detail"><form><input type="password"></form></main>
      </body></html>`,
      PAGE_URL,
    );

    expect(parsed.blockedReason).toMatch(/login form/i);
    expect(
      sanitizeNoPrices(
        "A durable chair.\nPrice: $10\nMonthly financing available\nSolid wood frame",
      ),
    ).toBe("A durable chair.\nSolid wood frame");
  });
});

class FakeRepository implements PhotoFetchRepository {
  job: PhotoFetchJobRow;
  items: Array<PhotoFetchItemRow & { status: string; reason: string | null; imagesAdded: number; descriptionFilled: boolean }>;
  targets = new Map<string, PhotoFetchTarget>();
  attachments: Array<{
    productId: string;
    images: number;
    description: string | null;
    fillDescription: boolean;
    descriptionFilled: boolean;
  }> = [];
  breadcrumbs = new Map<string, SupplierPageBreadcrumbData>();
  finishedStatus: string | null = null;
  cancelRequested = false;
  cancelAfterFirstResult = false;

  constructor(input: {
    items: Array<{ sku: string; productPageUrl: string | null }>;
    fillDescription?: boolean;
    targets: PhotoFetchTarget[];
    cancelAfterFirstResult?: boolean;
  }) {
    this.job = {
      id: "job-1",
      fillDescription: input.fillDescription === true,
      cancelRequested: false,
      status: "running",
    };
    this.items = input.items.map((item, index) => ({
      id: `item-${index}`,
      jobId: "job-1",
      position: index,
      sku: item.sku,
      productPageUrl: item.productPageUrl,
      status: "pending",
      reason: null,
      imagesAdded: 0,
      descriptionFilled: false,
    }));
    this.cancelAfterFirstResult = input.cancelAfterFirstResult === true;

    for (const target of input.targets) {
      this.targets.set(target.productId, target);
    }
  }

  async getJob(): Promise<PhotoFetchJobRow> {
    return this.job;
  }

  async recoverProcessingItems(): Promise<void> {
    for (const item of this.items) {
      if (item.status === "processing") {
        item.status = "pending";
      }
    }
  }

  async claimNextItem(): Promise<PhotoFetchItemRow | null> {
    const item = this.items.find((entry) => entry.status === "pending");

    if (!item) {
      return null;
    }

    item.status = "processing";

    return {
      id: item.id,
      jobId: item.jobId,
      position: item.position,
      sku: item.sku,
      productPageUrl: item.productPageUrl,
    };
  }

  async hasPendingItems(): Promise<boolean> {
    return this.items.some((item) => item.status === "pending");
  }

  async isCancelRequested(): Promise<boolean> {
    return this.cancelRequested;
  }

  async updateItemResult(input: {
    itemId: string;
    status: PhotoFetchItemOutcome["status"];
    reason: string | null;
    imagesAdded: number;
    descriptionFilled: boolean;
  }): Promise<void> {
    const item = this.items.find((entry) => entry.id === input.itemId);

    if (!item) {
      return;
    }

    item.status = input.status;
    item.reason = input.reason;
    item.imagesAdded = input.imagesAdded;
    item.descriptionFilled = input.descriptionFilled;

    if (this.cancelAfterFirstResult) {
      this.cancelRequested = true;
    }
  }

  async skipRemainingItems(_jobId: string, reason: string): Promise<void> {
    for (const item of this.items) {
      if (item.status === "pending" || item.status === "processing") {
        item.status = "skipped";
        item.reason = reason;
      }
    }
  }

  async finishJob(
    _jobId: string,
    status: "completed" | "cancelled" | "failed",
    lastError: string | null,
  ): Promise<void> {
    this.finishedStatus = status;
    this.job.status = status;
    this.job.cancelRequested = this.cancelRequested;

    if (lastError) {
      this.failedReason = lastError;
    }
  }

  failedReason: string | null = null;

  async findTarget(sku: string): Promise<PhotoFetchTarget | null> {
    return this.targets.get(sku) ?? null;
  }

  async attachImages(input: {
    productId: string;
    productName: string;
    images: Array<{ path: string; url: string }>;
    fillDescription: boolean;
    description: string | null;
  }): Promise<PhotoFetchAttachResult> {
    const target = this.targets.get(input.productId);

    if (!target) {
      return {
        status: "not_found",
        imagesAdded: 0,
        descriptionFilled: false,
      };
    }

    const descriptionFilled = Boolean(
      input.fillDescription &&
        input.description &&
        !target.description?.trim(),
    );

    if (descriptionFilled) {
      target.description = input.description;
    }

    if (target.imageCount > 0) {
      return {
        status: descriptionFilled ? "attached" : "has_photos",
        imagesAdded: 0,
        descriptionFilled,
      };
    }

    target.imageCount += input.images.length;
    this.attachments.push({
      productId: input.productId,
      images: input.images.length,
      description: input.description,
      fillDescription: input.fillDescription,
      descriptionFilled,
    });

    return {
      status: "attached",
      imagesAdded: input.images.length,
      descriptionFilled,
    };
  }

  async saveBreadcrumb(
    pageUrl: string,
    breadcrumb: SupplierPageBreadcrumbData,
  ): Promise<void> {
    if (!this.breadcrumbs.has(pageUrl)) {
      this.breadcrumbs.set(pageUrl, breadcrumb);
    }
  }
}

function fakeWriter(): {
  writer: PhotoFetchImageWriter;
  saved: Array<{ productId: string; buffer: Buffer }>;
  removed: string[];
} {
  const saved: Array<{ productId: string; buffer: Buffer }> = [];
  const removed: string[] = [];

  return {
    saved,
    removed,
    writer: {
      async save(productId, buffer) {
        saved.push({ productId, buffer });
        const index = saved.length;

        return {
          path: `products/${productId}/${index}.webp`,
          url: `https://media.example.test/products/${productId}/${index}.webp`,
        };
      },
      async remove(paths) {
        removed.push(...paths);
      },
    },
  };
}

describe("supplier photo fetch runner", () => {
  it("fetches matching pages, attaches photos and skips existing or missing products", async () => {
    const repo = new FakeRepository({
      items: [
        { sku: "OK-1", productPageUrl: PAGE_URL },
        { sku: "HAS-1", productPageUrl: PAGE_URL },
        { sku: "MISS-1", productPageUrl: PAGE_URL },
      ],
      targets: [
        {
          productId: "OK-1",
          productName: "Okay Chair",
          description: "",
          imageCount: 0,
        },
        {
          productId: "HAS-1",
          productName: "Has Chair",
          description: "Existing",
          imageCount: 1,
        },
      ],
    });
    const { writer, saved } = fakeWriter();
    const fetchedUrls: string[] = [];
    const slept: number[] = [];
    const downloaded: string[] = [];

    const summary = await runSupplierPhotoFetchJob("job-1", {
      repository: repo,
      writer,
      fetchPage: async (url) => {
        fetchedUrls.push(url);

        return {
          finalUrl: url,
          html: fixtureHtml({ model: "OK-1" }),
        };
      },
      downloadImage: async (url) => {
        downloaded.push(url);
        return Buffer.from(`image:${url}`);
      },
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
    });

    expect(summary).toMatchObject({
      status: "completed",
      processed: 3,
      done: 1,
      skipped: 1,
      failed: 1,
      imagesAdded: 2,
    });
    expect(fetchedUrls).toEqual([PAGE_URL]);
    expect(downloaded).toEqual([
      "https://nj.homelegance.com/u/HMLG/abc-1-main_l1.jpg",
      "https://nj.homelegance.com/u/HMLG/abc-1-side_l1.jpg",
    ]);
    expect(saved).toHaveLength(2);
    expect(repo.items.map((item) => item.status)).toEqual([
      "done",
      "skipped",
      "failed",
    ]);
    expect(repo.items[1].reason).toMatch(/already has photos/i);
    expect(repo.items[2].reason).toMatch(/No product matches this SKU/i);
    expect(repo.finishedStatus).toBe("completed");
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(5000);
  });

  it("refuses a page whose model does not equal the SKU", async () => {
    const repo = new FakeRepository({
      items: [{ sku: "BAD-1", productPageUrl: PAGE_URL }],
      targets: [
        {
          productId: "BAD-1",
          productName: "Bad Chair",
          description: "",
          imageCount: 0,
        },
      ],
    });
    const { writer, saved } = fakeWriter();

    const summary = await runSupplierPhotoFetchJob("job-1", {
      repository: repo,
      writer,
      fetchPage: async () => ({
        finalUrl: PAGE_URL,
        html: fixtureHtml({ model: "OTHER-2" }),
      }),
      downloadImage: async () => {
        throw new Error("download should not run");
      },
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async () => undefined,
      random: () => 0.5,
    });

    expect(summary).toMatchObject({
      status: "completed",
      processed: 1,
      failed: 1,
      imagesAdded: 0,
    });
    expect(saved).toHaveLength(0);
    expect(repo.items[0].reason).toMatch(/does not match SKU/);
    expect(repo.attachments).toHaveLength(0);
  });

  it("fills only empty descriptions when the option is on", async () => {
    const emptyUrl =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/empty-1/";
    const fullUrl =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/full-1/";
    const repo = new FakeRepository({
      items: [
        { sku: "EMPTY-1", productPageUrl: emptyUrl },
        { sku: "FULL-1", productPageUrl: fullUrl },
      ],
      fillDescription: true,
      targets: [
        {
          productId: "EMPTY-1",
          productName: "Empty Chair",
          description: "",
          imageCount: 0,
        },
        {
          productId: "FULL-1",
          productName: "Full Chair",
          description: "Owner wrote this.",
          imageCount: 0,
        },
      ],
    });
    const { writer } = fakeWriter();

    const summary = await runSupplierPhotoFetchJob("job-1", {
      repository: repo,
      writer,
      fetchPage: async (url) => ({
        finalUrl: url,
        html: fixtureHtml({
          model: url === fullUrl ? "FULL-1" : "EMPTY-1",
          description: "Fresh supplier description.",
        }),
      }),
      downloadImage: async (url) => Buffer.from(`image:${url}`),
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async () => undefined,
      random: () => 0,
    });

    expect(summary.status).toBe("completed");
    expect(repo.attachments).toHaveLength(2);
    expect(
      repo.attachments.find((item) => item.productId === "EMPTY-1"),
    ).toMatchObject({
      fillDescription: true,
      descriptionFilled: true,
      description: "Fresh supplier description.",
    });
    expect(
      repo.attachments.find((item) => item.productId === "FULL-1"),
    ).toMatchObject({
      fillDescription: true,
      descriptionFilled: false,
      description: "Fresh supplier description.",
    });
    expect(repo.targets.get("EMPTY-1")?.description).toBe(
      "Fresh supplier description.",
    );
    expect(repo.targets.get("FULL-1")?.description).toBe(
      "Owner wrote this.",
    );
  });

  it("fills an empty description on a product with photos and caches its breadcrumb", async () => {
    const repo = new FakeRepository({
      items: [{ sku: "PHOTO-1", productPageUrl: PAGE_URL }],
      fillDescription: true,
      targets: [
        {
          productId: "PHOTO-1",
          productName: "Photo Chair",
          description: "",
          imageCount: 1,
        },
      ],
    });
    const { writer } = fakeWriter();
    const fetched: string[] = [];

    const summary = await runSupplierPhotoFetchJob("job-1", {
      repository: repo,
      writer,
      fetchPage: async (url) => {
        fetched.push(url);
        return {
          finalUrl: url,
          html: fixtureHtml({
            model: "PHOTO-1",
            description: "Fresh supplier description.",
          }),
        };
      },
      downloadImage: async () => {
        throw new Error("download should not run");
      },
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async () => undefined,
      random: () => 0.5,
    });

    expect(summary).toMatchObject({
      status: "completed",
      processed: 1,
      done: 1,
      imagesAdded: 0,
    });
    expect(fetched).toEqual([PAGE_URL]);
    expect(repo.targets.get("PHOTO-1")?.description).toBe(
      "Fresh supplier description.",
    );
    expect(repo.breadcrumbs.get(PAGE_URL)?.breadcrumbTrail).toEqual([
      "Home",
      "Seating",
      "PHOTO-1",
    ]);
  });

  it("cancels after the current page and skips the remaining items", async () => {
    const repo = new FakeRepository({
      items: [
        { sku: "ONE-1", productPageUrl: PAGE_URL },
        { sku: "TWO-2", productPageUrl: PAGE_URL },
      ],
      cancelAfterFirstResult: true,
      targets: [
        {
          productId: "ONE-1",
          productName: "One Chair",
          description: "",
          imageCount: 0,
        },
        {
          productId: "TWO-2",
          productName: "Two Chair",
          description: "",
          imageCount: 0,
        },
      ],
    });
    const { writer } = fakeWriter();

    const summary = await runSupplierPhotoFetchJob("job-1", {
      repository: repo,
      writer,
      fetchPage: async (url) => ({
        finalUrl: url,
        html: fixtureHtml({ model: "ONE-1" }),
      }),
      downloadImage: async (url) => Buffer.from(`image:${url}`),
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async () => undefined,
      random: () => 0.5,
    });

    expect(summary).toMatchObject({
      status: "cancelled",
      processed: 1,
      done: 1,
    });
    expect(repo.items[1].status).toBe("skipped");
    expect(repo.items[1].reason).toBe("Cancelled");
    expect(repo.finishedStatus).toBe("cancelled");
  });
});
