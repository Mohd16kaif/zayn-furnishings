import { describe, expect, it } from "vitest";
import {
  readSupplierCategoryFromPage,
  runSupplierCategoryFetchJob,
  type CategoryFetchItemOutcome,
  type CategoryFetchItemRow,
  type CategoryFetchJobRow,
  type CategoryFetchRepository,
} from "../src/lib/supplierCategoryFetch";
import {
  resolveProviderForPageUrl,
  type SupplierPhotoProvider,
} from "../src/lib/supplierPhotoProviders";

const PAGE_URL =
  "https://nj.homelegance.com/seat_accentchairs/swivel-chair/abc-1/";

function provider(): SupplierPhotoProvider {
  const found = resolveProviderForPageUrl(PAGE_URL);

  if (!found) {
    throw new Error("Homelegance provider is not registered.");
  }

  return found;
}

function fixtureHtml(input: {
  model: string;
  breadcrumbHtml: string;
  title?: string;
}): string {
  const title = input.title ?? `${input.model} -- Accent Chair`;

  return `<!doctype html><html><head><title>${title}</title></head><body>
    ${input.breadcrumbHtml}
    <main class="product-detail">
      <h1>${input.model}</h1>
      <div id="picture_show_div" class="zoom-section">
        <a class="cloud-zoom-gallery" href="/u/HMLG/abc-1-main_l1.jpg">
          <img src="/u/HMLG/abc-1-main_s.jpg" alt="Accent Chair">
        </a>
      </div>
    </main>
  </body></html>`;
}

function listBreadcrumb(model: string): string {
  return `<nav aria-label="breadcrumb"><ol class="breadcrumb">
    <li><a href="/">Home</a></li>
    <li><a href="/bedroom/">Bedroom</a></li>
    <li><a href="/bedroom/king-beds/">King Beds</a></li>
    <li>${model}</li>
  </ol></nav>`;
}

describe("supplier category breadcrumbs", () => {
  it("reads the full supplier category path from structured breadcrumbs", () => {
    const parsed = provider().parseProductPage(
      fixtureHtml({
        model: "1326K-1EK*",
        breadcrumbHtml: listBreadcrumb("1326K-1EK*"),
      }),
      PAGE_URL,
    );

    expect(parsed.breadcrumbTrail).toEqual([
      "Home",
      "Bedroom",
      "King Beds",
      "1326K-1EK*",
    ]);
    expect(readSupplierCategoryFromPage(parsed, "1326K-1EK*")).toEqual({
      status: "category",
      category: "Bedroom > King Beds",
    });
  });

  it("reads the path from plain text Home > Bedroom > King Beds > SKU breadcrumbs", () => {
    const parsed = provider().parseProductPage(
      fixtureHtml({
        model: "1337-1*9",
        breadcrumbHtml:
          "<nav aria-label=\"breadcrumb\">Home &gt; Bedroom &gt; King Beds &gt; 1337-1*9</nav>",
      }),
      PAGE_URL,
    );

    expect(parsed.breadcrumbTrail).toEqual([
      "Home",
      "Bedroom",
      "King Beds",
      "1337-1*9",
    ]);
    expect(readSupplierCategoryFromPage(parsed, "1337-1*9")).toEqual({
      status: "category",
      category: "Bedroom > King Beds",
    });
  });

  it("leaves Home > SKU only breadcrumbs empty for manual choice", () => {
    const parsed = provider().parseProductPage(
      fixtureHtml({
        model: "MANUAL-1",
        title: "King Bed MANUAL-1",
        breadcrumbHtml:
          "<nav aria-label=\"breadcrumb\">Home &gt; MANUAL-1</nav>",
      }),
      PAGE_URL,
    );
    const reading = readSupplierCategoryFromPage(parsed, "MANUAL-1");

    expect(reading).toMatchObject({
      status: "manual",
      reason: expect.stringContaining("Home > SKU"),
    });
  });

  it("does not guess a category from the product name", () => {
    const parsed = provider().parseProductPage(
      fixtureHtml({
        model: "NOGUESS-1",
        title: "King Beds Collection NOGUESS-1",
        breadcrumbHtml:
          "<nav aria-label=\"breadcrumb\">Home &gt; NOGUESS-1</nav>",
      }),
      PAGE_URL,
    );

    expect(readSupplierCategoryFromPage(parsed, "NOGUESS-1").status).toBe(
      "manual",
    );
  });

  it("fails when the page model does not match the SKU", () => {
    const parsed = provider().parseProductPage(
      fixtureHtml({
        model: "OTHER-2",
        breadcrumbHtml: listBreadcrumb("OTHER-2"),
      }),
      PAGE_URL,
    );

    expect(readSupplierCategoryFromPage(parsed, "EXPECTED-1")).toMatchObject({
      status: "failed",
      reason: expect.stringContaining("does not match SKU"),
    });
  });
});

class FakeCategoryFetchRepository implements CategoryFetchRepository {
  job: CategoryFetchJobRow;
  items: Array<
    CategoryFetchItemRow & {
      status: string;
      reason: string | null;
      supplierCategory: string | null;
      processed: boolean;
    }
  >;
  recovered = false;
  finishedStatus: string | null = null;
  cancelAfterFirstResult = false;

  constructor(input: {
    items: Array<{
      sku: string;
      productPageUrl: string | null;
      productId?: string | null;
    }>;
    cancelAfterFirstResult?: boolean;
  }) {
    this.job = {
      id: "job-1",
      cancelRequested: false,
      status: "running",
    };
    this.items = input.items.map((item, index) => ({
      id: `item-${index}`,
      jobId: "job-1",
      position: index,
      productId: item.productId ?? `product-${index}`,
      sku: item.sku,
      productPageUrl: item.productPageUrl,
      status: "pending",
      reason: null,
      supplierCategory: null,
      processed: false,
    }));
    this.cancelAfterFirstResult = input.cancelAfterFirstResult === true;
  }

  async getJob(jobId: string) {
    return jobId === this.job.id ? this.job : null;
  }

  async recoverProcessingItems() {
    this.recovered = true;

    for (const item of this.items) {
      if (item.status === "processing") {
        item.status = "pending";
      }
    }
  }

  async claimNextItem(jobId: string) {
    if (jobId !== this.job.id) {
      return null;
    }

    const item = this.items.find((entry) => entry.status === "pending");

    if (!item) {
      return null;
    }

    item.status = "processing";

    return {
      id: item.id,
      jobId: item.jobId,
      position: item.position,
      productId: item.productId,
      sku: item.sku,
      productPageUrl: item.productPageUrl,
    };
  }

  async hasPendingItems(jobId: string) {
    return (
      jobId === this.job.id &&
      this.items.some((entry) => entry.status === "pending")
    );
  }

  async isCancelRequested(jobId: string) {
    return jobId === this.job.id && this.job.cancelRequested;
  }

  async updateItemResult(input: {
    itemId: string;
    status: CategoryFetchItemOutcome["status"];
    supplierCategory: string | null;
    reason: string | null;
  }) {
    const item = this.items.find((entry) => entry.id === input.itemId);

    if (!item) {
      return;
    }

    item.status = input.status;
    item.supplierCategory = input.supplierCategory;
    item.reason = input.reason;
    item.processed = true;

    if (this.cancelAfterFirstResult) {
      this.job.cancelRequested = true;
    }
  }

  async skipRemainingItems(jobId: string, reason: string) {
    if (jobId !== this.job.id) {
      return;
    }

    for (const item of this.items) {
      if (item.status === "pending" || item.status === "processing") {
        item.status = "skipped";
        item.reason = reason;
      }
    }
  }

  async finishJob(
    jobId: string,
    status: "completed" | "cancelled" | "failed",
    _lastError: string | null,
  ) {
    if (jobId !== this.job.id) {
      return;
    }

    this.job.status = status;
    this.finishedStatus = status;
  }
}

describe("supplier category fetch runner", () => {
  it("collects categories, records manual items and failures, and paces pages", async () => {
    const urlA =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/a-1/";
    const urlB =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/b-1/";
    const urlBad =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/c-1/";
    const pages = new Map([
      [
        urlA,
        fixtureHtml({
          model: "1326K-1EK*",
          breadcrumbHtml: listBreadcrumb("1326K-1EK*"),
        }),
      ],
      [
        urlB,
        fixtureHtml({
          model: "1337-1*9",
          breadcrumbHtml:
            "<nav aria-label=\"breadcrumb\">Home &gt; 1337-1*9</nav>",
        }),
      ],
      [
        urlBad,
        fixtureHtml({
          model: "OTHER-2",
          breadcrumbHtml: listBreadcrumb("OTHER-2"),
        }),
      ],
    ]);
    const repo = new FakeCategoryFetchRepository({
      items: [
        { sku: "1326K-1EK*", productPageUrl: urlA },
        { sku: "1337-1*9", productPageUrl: urlB },
        { sku: "BAD-1", productPageUrl: urlBad },
        { sku: "NO-URL", productPageUrl: null },
      ],
    });
    const fetched: string[] = [];
    const slept: number[] = [];
    const summary = await runSupplierCategoryFetchJob("job-1", {
      repository: repo,
      fetchPage: async (url) => {
        fetched.push(url);

        return { finalUrl: url, html: pages.get(url) ?? "" };
      },
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
    });

    expect(summary).toEqual({
      status: "completed",
      processed: 4,
      done: 1,
      manual: 1,
      skipped: 0,
      failed: 2,
    });
    expect(fetched).toEqual([urlA, urlB, urlBad]);
    expect(repo.recovered).toBe(true);
    expect(
      repo.items.map((item) => ({
        sku: item.sku,
        status: item.status,
        supplierCategory: item.supplierCategory,
      })),
    ).toEqual([
      {
        sku: "1326K-1EK*",
        status: "done",
        supplierCategory: "Bedroom > King Beds",
      },
      { sku: "1337-1*9", status: "manual", supplierCategory: null },
      { sku: "BAD-1", status: "failed", supplierCategory: null },
      { sku: "NO-URL", status: "failed", supplierCategory: null },
    ]);
    expect(repo.items[1].reason).toMatch(/Home > SKU/);
    expect(repo.items[2].reason).toMatch(/does not match SKU/);
    expect(repo.items[3].reason).toBe("No product page URL.");
    expect(repo.finishedStatus).toBe("completed");
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(7500);
  });

  it("cancels and skips the remaining items", async () => {
    const urlA =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/a-1/";
    const urlB =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/b-1/";
    const repo = new FakeCategoryFetchRepository({
      items: [
        { sku: "1326K-1EK*", productPageUrl: urlA },
        { sku: "1337-1*9", productPageUrl: urlB },
      ],
      cancelAfterFirstResult: true,
    });
    const summary = await runSupplierCategoryFetchJob("job-1", {
      repository: repo,
      fetchPage: async (url) => ({
        finalUrl: url,
        html: fixtureHtml({
          model: "1326K-1EK*",
          breadcrumbHtml: listBreadcrumb("1326K-1EK*"),
        }),
      }),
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
