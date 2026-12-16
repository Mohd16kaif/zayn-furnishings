import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "../src/config/env";

vi.mock("../src/lib/customerAuth", () => ({
  requireCustomer: (
    req: {
      get?: (name: string) => string | undefined;
      customer?: unknown;
    },
    _res: unknown,
    next: () => void,
  ) => {
    req.customer = { id: req.get?.("x-test-customer-id") ?? "customer-default" };
    next();
  },
}));

import { ordersRouter } from "../src/routes/orders";
import { publicRouter } from "../src/routes/public";

const STOREFRONT_KEY = "rate-limit-test-storefront-key";

let server: Server | null = null;
let baseUrl = "";
let counter = 0;

function uniqueVisitorIp(prefix: number): string {
  counter += 1;
  return `203.0.${prefix}.${(counter % 240) + 1}`;
}

async function start(router: express.Router, prefix: string): Promise<void> {
  const app = express();

  app.set("trust proxy", true);
  app.use(express.json());
  app.use(prefix, router);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function stop(): Promise<void> {
  if (!server) {
    return;
  }

  const current = server;
  server = null;
  await new Promise<void>((resolve, reject) => {
    current.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function post(
  path: string,
  visitorIp: string,
  customerId: string,
  body: unknown = {},
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-storefront-key": STOREFRONT_KEY,
      "x-visitor-ip": visitorIp,
      "x-forwarded-for": "10.0.0.8",
      "x-test-customer-id": customerId,
    },
    body: JSON.stringify(body),
  });
}

beforeAll(() => {
  (env as { STOREFRONT_API_KEY?: string }).STOREFRONT_API_KEY =
    STOREFRONT_KEY;
});

afterEach(stop);

afterAll(() => {
  (env as { STOREFRONT_API_KEY?: string }).STOREFRONT_API_KEY = undefined;
});

describe("order and discount preview rate-limit keys", () => {
  it("gives two visitor IPs separate order-creation buckets", async () => {
    await start(ordersRouter, "/api");
    const visitorA = uniqueVisitorIp(114);
    const visitorB = uniqueVisitorIp(115);

    for (let index = 0; index < 10; index += 1) {
      expect(
        (
          await post(
            "/api/orders",
            visitorA,
            `customer-ip-${index}`,
            {},
          )
        ).status,
      ).toBe(400);
    }

    expect(
      (await post("/api/orders", visitorA, "customer-ip-blocked", {})).status,
    ).toBe(429);
    expect(
      (await post("/api/orders", visitorB, "customer-ip-other", {})).status,
    ).toBe(400);
  });

  it("also limits order creation per customer id", async () => {
    await start(ordersRouter, "/api");
    const customerId = "customer-per-id";

    for (let index = 0; index < 10; index += 1) {
      expect(
        (
          await post(
            "/api/orders",
            uniqueVisitorIp(116),
            customerId,
            {},
          )
        ).status,
      ).toBe(400);
    }

    expect(
      (await post("/api/orders", uniqueVisitorIp(116), customerId, {})).status,
    ).toBe(429);
    expect(
      (
        await post(
          "/api/orders",
          uniqueVisitorIp(116),
          "customer-per-id-other",
          {},
        )
      ).status,
    ).toBe(400);
  });

  it("gives two visitor IPs separate discount-preview buckets", async () => {
    await start(publicRouter, "/api/public");
    const visitorA = uniqueVisitorIp(117);
    const visitorB = uniqueVisitorIp(118);

    for (let index = 0; index < 20; index += 1) {
      expect(
        (
          await post(
            "/api/public/discount/preview",
            visitorA,
            "ignored",
            {},
          )
        ).status,
      ).toBe(400);
    }

    expect(
      (
        await post(
          "/api/public/discount/preview",
          visitorA,
          "ignored",
          {},
        )
      ).status,
    ).toBe(429);
    expect(
      (
        await post(
          "/api/public/discount/preview",
          visitorB,
          "ignored",
          {},
        )
      ).status,
    ).toBe(400);
  });
});
