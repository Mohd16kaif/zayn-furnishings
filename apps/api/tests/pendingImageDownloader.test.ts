import http from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  LowDiskSpaceError,
  buildProductImageRows,
  classifyImageFailure,
  createSerialGate,
  runPendingImageDownload,
  type PendingImageProduct,
  type PendingImageRepository,
  type ProductImageWriter,
} from "../src/lib/pendingImageDownloader";
import { ImageDownloadError } from "../src/lib/imageDownload";

let server: http.Server;
let baseUrl: string;
let pngA: Buffer;
let pngB: Buffer;
let largePng: Buffer;
let bombPng: Buffer;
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

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;

  for (const byte of buffer) {
    crc ^= byte;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(
    crc32(Buffer.concat([typeBuffer, data])),
    0,
  );

  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function megapixelBombPng(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(12000, 0);
  header.writeUInt32BE(9000, 4);
  header[8] = 8;
  header[9] = 2;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlib.deflateSync(Buffer.alloc(3))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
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

  largePng = await sharp(randomBytes(2600 * 2600 * 3), {
    raw: { width: 2600, height: 2600, channels: 3 },
  })
    .png({ compressionLevel: 6 })
    .toBuffer();
  bombPng = megapixelBombPng();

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

    if (url.pathname === "/large.png") {
      response.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(largePng.length),
      });
      response.end(largePng);
      return;
    }

    if (url.pathname === "/huge-45mb.png") {
      response.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(45 * 1024 * 1024),
      });
      response.end();
      return;
    }

    if (url.pathname === "/bomb.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(bombPng);
      return;
    }

    if (url.pathname === "/html") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<html>not an image</html>");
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

  it("downloads a 20 MB image", async () => {
    expect(largePng.length).toBeGreaterThan(10 * 1024 * 1024);

    const { repository, saves } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/large.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsDone).toBe(1);
    expect(summary.productsFailed).toBe(0);
    expect(summary.imagesSaved).toBe(1);
    expect(saves).toHaveLength(1);
  });

  it("rejects a 45 MB image as too_large", async () => {
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/huge-45mb.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsFailed).toBe(1);
    expect(summary.failures[0]).toMatchObject({
      code: "too_large",
    });
    expect(summary.failures[0].reason).toContain("larger than");
  });

  it("rejects a megapixel bomb as too_large", async () => {
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/bomb.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsFailed).toBe(1);
    expect(summary.failures[0]).toMatchObject({
      code: "too_large",
    });
    expect(summary.failures[0].reason).toContain("100 megapixel");
  });

  it("rejects HTML content as not_an_image", async () => {
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/html`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsFailed).toBe(1);
    expect(summary.failures[0]).toMatchObject({
      code: "not_an_image",
    });
  });

  it("records not_found and does not retry the URL", async () => {
    hits.delete("/missing.png");
    const { repository } = createRepository([
      product("p1", "SKU-1", [`${baseUrl}/missing.png`]),
    ]);
    const { writer } = createWriter();

    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.failures[0]).toMatchObject({ code: "not_found" });
    expect(hits.get("/missing.png")).toBe(1);
  });

  it("persists a failure code and clears it after a successful retry", async () => {
    let urls = [`${baseUrl}/missing.png`];
    const markFailure = vi.fn(async () => undefined);
    const clearFailure = vi.fn(async () => undefined);
    const repository: PendingImageRepository = {
      async listProducts() {
        return [product("p1", "SKU-1", urls)];
      },
      async saveImages() {
        return true;
      },
      markFailure,
      clearFailure,
    };
    const { writer } = createWriter();

    await runPendingImageDownload(runOptions(repository, writer));

    expect(markFailure).toHaveBeenCalledTimes(1);
    expect(markFailure.mock.calls[0][0]).toMatchObject({
      productId: "p1",
      code: "not_found",
    });

    urls = [`${baseUrl}/a.png`];
    const summary = await runPendingImageDownload(
      runOptions(repository, writer),
    );

    expect(summary.productsDone).toBe(1);
    expect(clearFailure).toHaveBeenCalledWith("p1");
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
    expect(summary.failures[0]).toMatchObject({ code: "low_disk" });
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

describe("classifyImageFailure", () => {
  it("maps a timeout to the timeout code", () => {
    expect(
      classifyImageFailure(
        new ImageDownloadError("download timed out", {
          retryable: true,
        }),
      ),
    ).toBe("timeout");
  });
});

describe("createSerialGate", () => {
  it("runs work one at a time", async () => {
    const gate = createSerialGate();
    let active = 0;
    let maximum = 0;

    async function task(): Promise<void> {
      await gate.run(async () => {
        active += 1;
        maximum = Math.max(maximum, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
      });
    }

    await Promise.all([task(), task(), task()]);

    expect(maximum).toBe(1);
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
