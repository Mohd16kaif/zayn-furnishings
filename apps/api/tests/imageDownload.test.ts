import http from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ImageDownloadError,
  downloadImage,
  isBlockedAddress,
  safeUrlLabel,
  validateImageUrl,
} from "../src/lib/imageDownload";

let server: http.Server;
let port: number;
let baseUrl: string;
let png: Buffer;
const hits = new Map<string, number>();

function hit(pathname: string): void {
  hits.set(pathname, (hits.get(pathname) ?? 0) + 1);
}

function options(overrides: Record<string, unknown> = {}) {
  return {
    allowHosts: new Set(["127.0.0.1"]),
    allowHttpForTests: true,
    allowPrivateAddressesForTests: true,
    delayMs: 0,
    retryDelayMs: 5,
    timeoutMs: 1000,
    ...overrides,
  };
}

beforeAll(async () => {
  png = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 180, g: 120, b: 60 },
    },
  })
    .png()
    .toBuffer();

  server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    hit(url.pathname);

    switch (url.pathname) {
      case "/ok":
        response.writeHead(200, { "content-type": "image/png" });
        response.end(png);
        return;
      case "/missing":
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("missing");
        return;
      case "/forbidden":
        response.writeHead(403, { "content-type": "text/plain" });
        response.end("forbidden");
        return;
      case "/retry":
        if ((hits.get("/retry") ?? 0) < 2) {
          response.writeHead(429, { "content-type": "text/plain" });
          response.end("retry later");
          return;
        }
        response.writeHead(200, { "content-type": "image/png" });
        response.end(png);
        return;
      case "/retry-500":
        if ((hits.get("/retry-500") ?? 0) < 2) {
          response.writeHead(500, { "content-type": "text/plain" });
          response.end("server error");
          return;
        }
        response.writeHead(200, { "content-type": "image/png" });
        response.end(png);
        return;
      case "/redirect-other":
        response.writeHead(302, {
          location: `http://localhost:${port}/ok`,
        });
        response.end();
        return;
      case "/redirect-same":
        response.writeHead(302, { location: "/ok" });
        response.end();
        return;
      case "/text":
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("not an image");
        return;
      case "/big":
        response.writeHead(200, {
          "content-type": "image/png",
          "content-length": "2048",
        });
        response.end(Buffer.alloc(2048, 7));
        return;
      case "/slow":
        setTimeout(() => {
          if (!response.destroyed) {
            response.writeHead(200, { "content-type": "image/png" });
            response.end(png);
          }
        }, 2000);
        return;
      default:
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("missing");
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

describe("downloadImage", () => {
  it("downloads an image", async () => {
    const body = await downloadImage(`${baseUrl}/ok`, options());

    expect(Buffer.compare(body, png)).toBe(0);
  });

  it("does not retry a 404", async () => {
    hits.delete("/missing");

    await expect(
      downloadImage(`${baseUrl}/missing`, options()),
    ).rejects.toMatchObject({ status: 404, retryable: false });

    expect(hits.get("/missing")).toBe(1);
  });

  it("does not retry a 403", async () => {
    hits.delete("/forbidden");

    await expect(
      downloadImage(`${baseUrl}/forbidden`, options()),
    ).rejects.toMatchObject({ status: 403, retryable: false });

    expect(hits.get("/forbidden")).toBe(1);
  });

  it("retries a 429 and succeeds", async () => {
    hits.delete("/retry");

    const body = await downloadImage(`${baseUrl}/retry`, options());

    expect(Buffer.compare(body, png)).toBe(0);
    expect(hits.get("/retry")).toBe(2);
  });

  it("retries a 500 and succeeds", async () => {
    hits.delete("/retry-500");

    const body = await downloadImage(
      `${baseUrl}/retry-500`,
      options(),
    );

    expect(Buffer.compare(body, png)).toBe(0);
    expect(hits.get("/retry-500")).toBe(2);
  });

  it("rejects a redirect to another host", async () => {
    hits.delete("/redirect-other");
    hits.delete("/ok");

    await expect(
      downloadImage(`${baseUrl}/redirect-other`, options()),
    ).rejects.toThrow(/host not allowed: localhost/);

    expect(hits.get("/redirect-other")).toBe(1);
    expect(hits.get("/ok") ?? 0).toBe(0);
  });

  it("follows a redirect on the same host", async () => {
    const body = await downloadImage(
      `${baseUrl}/redirect-same`,
      options(),
    );

    expect(Buffer.compare(body, png)).toBe(0);
  });

  it("rejects non-image content", async () => {
    await expect(
      downloadImage(`${baseUrl}/text`, options()),
    ).rejects.toThrow(/content-type is text\/plain/);
  });

  it("rejects an oversized file", async () => {
    await expect(
      downloadImage(`${baseUrl}/big`, options({ maxBytes: 1024 })),
    ).rejects.toThrow(/file is larger than 1024 bytes/);
  });

  it("times out", async () => {
    const started = Date.now();

    await expect(
      downloadImage(
        `${baseUrl}/slow`,
        options({ timeoutMs: 150, maxAttempts: 1 }),
      ),
    ).rejects.toThrow(/timed out/);

    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("blocks a private address unless explicitly allowed for tests", async () => {
    hits.delete("/ok");

    await expect(
      downloadImage(
        `${baseUrl}/ok`,
        options({ allowPrivateAddressesForTests: false }),
      ),
    ).rejects.toThrow(/private, loopback or link-local/);

    expect(hits.get("/ok")).toBeUndefined();
  });

  it("blocks a hostname that resolves to a private address", async () => {
    await expect(
      downloadImage(
        `http://localhost:${port}/ok`,
        options({
          allowHosts: new Set(["localhost"]),
          allowPrivateAddressesForTests: false,
        }),
      ),
    ).rejects.toThrow(/private, loopback or link-local/);
  });

  it("requires https outside tests", async () => {
    await expect(
      downloadImage(
        `${baseUrl}/ok`,
        options({ allowHttpForTests: false }),
      ),
    ).rejects.toThrow(/must use https/);
  });

  it("rejects a host outside the allow list", () => {
    expect(() =>
      validateImageUrl(`${baseUrl}/ok`, {
        allowHosts: new Set(["example.com"]),
        allowHttpForTests: true,
      }),
    ).toThrow(/host not allowed/);
  });

  it("formats a safe label without the full URL", () => {
    const label = safeUrlLabel(
      `${baseUrl}/core/media/media.nl?id=123&h=secret-token-abcdefgh`,
    );

    expect(label).toContain("127.0.0.1");
    expect(label).toContain("abcdefgh");
    expect(label).not.toContain("secret-token");
  });
});

describe("isBlockedAddress", () => {
  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.10.10",
    "172.16.0.1",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:127.0.0.1",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows %s", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

it("exposes a typed download error", async () => {
  const error = await downloadImage(
    `${baseUrl}/missing`,
    options(),
  ).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(ImageDownloadError);
});
