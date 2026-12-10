import http from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LowDiskSpaceError,
  buildProductImageRows,
  runPendingImageDownload,
  type PendingImageProduct,
  type PendingImageRepository,
  type ProductImageWriter,
} from "../src/lib/pendingImageDownloader";

let server: http.Server;
let baseUrl: string;
let pngA: Buffer;
let pngB: Buffer;
const hits = new Map<string, number>();

function hit(pathname: string): void {
  hits.set(pathname, (hits.get(pathname) ?? 0) + 1);
}

type SaveRecord = {
  productId: string;
  buffer: Buffer;
  path: string;
  url: string;
};

function createRepository(products: PendingImageProduct[]): {
  repository: PendingImageRepository;
  saves: Array<{
    productId: string;
    productName: string;
    images: Array<{ path: string; url: string }>;
  }>;
} {
  const saves: Array<{
    productId: string;
    productName: string;
    images: Array<{ path: string; url: string }>;
  }> = [];

  return {
    saves,
    repository: {
      async listProducts({ limit, sku }) {
        let rows = products;

        if (sku) {
          rows = rows.filter(
            (product) =>
              product.sku.toLowerCase() === sku.toLowerCase(),
          );
        }

        if (limit !== undefined) {
          rows = rows.slice(0, limit);
        }

        return rows;
      },
      async saveImages(input) {
        saves.push(input);
        return true;
      },
    },
  };
}

function createWriter(options?: {
  failOnSave?: number;
  failure?: Error;
}): {
  writer: ProductImageWriter;
  saves: SaveRecord[];
  removed: string[];
} {
  const saves: SaveRecord[] = [];
  const removed: string[] = [];
  let calls = 0;

  return {
    saves,
    removed,
    writer: {
      async save(productId, buffer) {
        calls += 1;

        if (options?.failOnSave === calls) {
          throw options.failure ?? new Error("test save failure");
        }

        const path = `products/${productId}/${calls}.webp`;
        const url = `http://media.local/${calls}.webp`;

        saves.push({ productId, buffer, path, url });

        return { path, url };
      },
      async remove(paths) {
        removed.push(...paths);
      },
    },
  };
}

function product(
  id: string,
  sku: string,
  urls: string[],
): PendingImageProduct {
  return {
    id,
    sku,
    name: `Product ${sku}`,
    pendingImageUrls: urls,
  };
}

function runOptions(
  repository: PendingImageRepository,
  writer: ProductImageWriter,
  overrides: Record<string, unknown> = {},
) {
  return {
    repository,
    writer,
    allowHosts: ["127.0.0.1"],
    timeoutMs: 1000,
    retryDelayMs: 5,
    delayMs: 0,
    transport: {
      allowHttpForTests: true,
      allowPrivateAddressesForTests: true,
    },
    ...overrides,
  };
}

beforeAll(async () => {
  pngA = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 200, g: 80, b: 40 },
    },
  })
    .png()
    .toBuffer();

  pngB = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 20, g: 90, b: 160 },
    },
  })
    .png()
    .toBuffer();

  server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    hit(url.pathname);

    if (url.pathname === "/a.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(pngA);
      return;
    }

    if (url.pathname === "/b.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(pngB);
      return;
    }

    if (
      url.pathname === "/same-1.png" ||
      url.pathname === "/same-2.png"
    ) {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(pngA);
      return;
    }

    response.writeHead(404, { "content-type": "text/plain" });
    response.end("missing");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

describe("runPendingImageDownload", () => {
  it("writes nothing in dry-run mode", async () => {
    hits.clear();
    const { repository, saves } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/a.png`]),
    ]);
    const { writer, saves: imageSaves } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer, { dryRun: true }),
    );

    expect(summary.urlsPlanned).toBe(1);
    expect(summary.imagesSaved).toBe(0);
    expect(saves).toHaveLength(0);
    expect(imageSaves).toHaveLength(0);
    expect(hits.get("/a.png")).toBeUndefined();
  });

  it("skips identical bytes within one product", async () => {
    const { repository, saves } = createRepository([
      product("p1", "SKU-1", [
        `${baseUrl}/same-1.png`,
        `${baseUrl}/same-2.png`,
      ]),
    ]);
    const { writer, saves: imageSaves } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsDone).toBe(1);
    expect(summary.imagesSaved).toBe(1);
    expect(imageSaves).toHaveLength(1);
    expect(saves[0].images).toHaveLength(1);
  });

  it("downloads a repeated URL once and stores one copy per product", async () => {
    hits.clear();
    const { repository, saves } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/a.png`]),
      product("p2", "SKU-2", [`${baseUrl}/a.png`]),
    ]);
    const { writer, saves: imageSaves } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(hits.get("/a.png")).toBe(1);
    expect(summary.productsDone).toBe(2);
    expect(summary.imagesSaved).toBe(2);
    expect(imageSaves).toHaveLength(2);
    expect(imageSaves[0].path).not.toBe(imageSaves[1].path);
  });

  it("cleans up a partly saved product and can resume", async () => {
    const productRow = product("p1", "SKU-1", [
      `${baseUrl}/a.png`,
      `${baseUrl}/b.png`,
    ]);
    const { repository, saves } = createRepository([productRow]);
    const failing = createWriter({
      failOnSave: 2,
      failure: new Error("simulated disk error"),
    });

    const first = await runPendingImageDownload(
      runOptions(repository, failing.writer),
    );

    expect(first.productsDone).toBe(0);
    expect(first.productsFailed).toBe(1);
    expect(saves).toHaveLength(0);
    expect(failing.removed).toHaveLength(1);

    const retry = createWriter();
    const second = await runPendingImageDownload(
      runOptions(repository, retry.writer),
    );

    expect(second.productsDone).toBe(1);
    expect(second.imagesSaved).toBe(2);
    expect(saves).toHaveLength(1);
    expect(saves[0].images).toHaveLength(2);
    expect(retry.saves).toHaveLength(2);
  });

  it("stops cleanly when the media disk is low", async () => {
    hits.clear();
    const { repository, saves } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/a.png`]),
      product("p2", "SKU-2", [`${baseUrl}/b.png`]),
    ]);
    const { writer, saves: imageSaves } = createWriter({
      failOnSave: 1,
      failure: new LowDiskSpaceError(),
    });

    const summary = await runPendingImageDownload(
      runOptions(repository, writer, { concurrency: 1 }),
    );

    expect(summary.stopped).toBe("low-disk");
    expect(summary.productsDone).toBe(0);
    expect(summary.imagesSaved).toBe(0);
    expect(imageSaves).toHaveLength(0);
    expect(saves).toHaveLength(0);
    expect(hits.get("/b.png")).toBeUndefined();
  });

  it("rejects products with more than four pending URLs", async () => {
    hits.clear();
    const { repository } = createRepository([
      product("p1", "SKU-1", [
        `${baseUrl}/a.png`,
        `${baseUrl}/b.png`,
        `${baseUrl}/a.png?2`,
        `${baseUrl}/b.png?2`,
        `${baseUrl}/a.png?3`,
      ]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsFailed).toBe(1);
    expect(summary.failures[0].reason).toContain("maximum is 4");
    expect(hits.size).toBe(0);
  });

  it("honors an explicit host allow list", async () => {
    hits.clear();
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/a.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer, {
        allowHosts: ["example.com"],
      }),
    );

    expect(summary.productsFailed).toBe(1);
    expect(summary.failures[0].reason).toContain("host not allowed");
    expect(hits.size).toBe(0);
  });

  it("limits the number of products", async () => {
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/a.png`]),
      product("p2", "SKU-2", [`${baseUrl}/b.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer, { limit: 1 }),
    );

    expect(summary.productsConsidered).toBe(1);
    expect(summary.productsDone).toBe(1);
  });
});

describe("buildProductImageRows", () => {
  it("matches the admin upload row fields", () => {
    const rows = buildProductImageRows("product-1", "Linen Chair", [
      { path: "products/product-1/a.webp", url: "http://media/a.webp" },
      { path: "products/product-1/b.webp", url: "http://media/b.webp" },
    ]);

    expect(rows).toEqual([
      {
        productId: "product-1",
        url: "http://media/a.webp",
        storagePath: "products/product-1/a.webp",
        altText: "Linen Chair",
        focalX: 50,
        focalY: 50,
        sortOrder: 0,
      },
      {
        productId: "product-1",
        url: "http://media/b.webp",
        storagePath: "products/product-1/b.webp",
        altText: "Linen Chair",
        focalX: 50,
        focalY: 50,
        sortOrder: 1,
      },
    ]);
  });
});
