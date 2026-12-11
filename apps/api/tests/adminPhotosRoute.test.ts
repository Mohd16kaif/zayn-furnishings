import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "staff" as "owner" | "staff",
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: { get: (name: string) => string | undefined; admin?: unknown },
    res: { status: (code: number) => { json: (body: unknown) => void } },
    next: () => void,
  ) => {
    if (!req.get("x-admin-session")) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    req.admin = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "admin@example.com",
      name: "Admin",
      role: state.role,
    };
    next();
  },
  requireRole: (role: string) => (
    req: { admin?: { role: string } },
    res: { status: (code: number) => { json: (body: unknown) => void } },
    next: () => void,
  ) => {
    if (!req.admin) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    if (req.admin.role !== role) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    next();
  },
}));

import { adminPhotosRouter } from "../src/routes/adminPhotos";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/admin", adminPhotosRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });

  baseUrl = `http://127.0.0.1:${
    (server.address() as AddressInfo).port
  }`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

describe("admin photo download routes", () => {
  it("requires an admin session", async () => {
    const response = await fetch(`${baseUrl}/admin/products/photos`);

    expect(response.status).toBe(401);
  });

  it("only lets the owner read status, start and retry", async () => {
    state.role = "staff";

    for (const [method, path] of [
      ["GET", "/admin/products/photos"],
      ["POST", "/admin/products/photos/start"],
      ["POST", "/admin/products/photos/retry"],
      ["GET", "/admin/products/photos/failed"],
    ] as const) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "x-admin-session": "session" },
      });

      expect(response.status).toBe(403);
    }
  });
});
