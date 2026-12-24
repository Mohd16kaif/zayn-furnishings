import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  existingZone: {
    id: "11111111-1111-4111-8111-111111111111",
    name: "DMV",
    zipStart: "20001",
    zipEnd: "20010",
    feeCents: 19900,
    freeOverCents: null,
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  },
}));

vi.mock("../src/db/client", () => ({
  db: {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      const chain = {
        from() {
          return chain;
        },
        where() {
          return chain;
        },
        limit() {
          return Promise.resolve([state.existingZone]);
        },
      };

      return callback({
        select: () => chain,
        update: () => {
          throw new Error("Unexpected update for an invalid range.");
        },
        insert: () => {
          throw new Error("Unexpected insert for an invalid range.");
        },
      });
    },
  },
  connection: null,
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: "22222222-2222-4222-8222-222222222222",
      email: "owner@example.com",
      name: "Owner",
      role: "owner",
    };
    next();
  },
  requireRole: () => (_req: unknown, _res: unknown, next: () => void) => {
    next();
  },
}));

import { adminDeliveryZonesRouter } from "../src/routes/adminDeliveryZones";

let server: Server;
let baseUrl: string;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});

  const app = express();
  app.use(express.json());
  app.use("/admin", adminDeliveryZonesRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("admin delivery zone area validation", () => {
  it("rejects creating a zone outside DC, MD and VA", async () => {
    const response = await fetch(`${baseUrl}/admin/delivery-zones`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Nationwide",
        zip_start: "10001",
        zip_end: "90210",
        fee_cents: 19900,
        free_over_cents: null,
      }),
    });
    const body = (await response.json()) as {
      error: string;
      fields?: Record<string, string>;
    };

    expect(response.status).toBe(400);
    expect(body.error).toBe("Please check the highlighted fields.");
    expect(body.fields).toMatchObject({
      zip_start:
        "Delivery zones must be within Washington, D.C., Maryland and Virginia.",
    });
  });

  it("rejects expanding a zone beyond DC, MD and VA", async () => {
    const response = await fetch(
      `${baseUrl}/admin/delivery-zones/${state.existingZone.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ zip_end: "90210" }),
      },
    );
    const body = (await response.json()) as {
      error: string;
      fields?: Record<string, string>;
    };

    expect(response.status).toBe(400);
    expect(body.error).toBe("Please check the highlighted fields.");
    expect(body.fields).toMatchObject({
      zip_start:
        "Delivery zones must be within Washington, D.C., Maryland and Virginia.",
    });
  });
});
