import { randomBytes } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { adminUsers, auditLog, storeSettings } from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

const state = vi.hoisted(() => ({
  adminId: "00000000-0000-4000-8000-000000000000",
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: state.adminId,
      role: "staff",
      email: "announcement-test@example.com",
      name: "Announcement test",
    };
    next();
  },
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

let server: Server | null = null;
let baseUrl = "";
let client: PostgresClient | null = null;
let database: Database | null = null;
let adminEmail = "";

function suffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

async function getAdmin() {
  const response = await fetch(`${baseUrl}/admin/announcement`);

  expect(response.status).toBe(200);
  return response.json();
}

async function patchAdmin(body: unknown) {
  return fetch(`${baseUrl}/admin/announcement`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function getPublicSettings() {
  const response = await fetch(`${baseUrl}/api/public/settings`);

  expect(response.status).toBe(200);
  return response.json();
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  client = postgres(TEST_DATABASE_URL, { max: 2, onnotice: () => {} });
  database = drizzle(client);

  adminEmail = `announcement-${suffix()}@example.com`;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: adminEmail,
      name: "Announcement test",
      role: "staff",
    })
    .returning({ id: adminUsers.id });
  state.adminId = admin.id;

  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "announcement_bar"));

  const { adminAnnouncementRouter } = await import(
    "../src/routes/adminAnnouncement"
  );
  const { publicRouter } = await import("../src/routes/public");

  const app = express();
  app.use(express.json());
  app.use("/admin", adminAnnouncementRouter);
  app.use("/api/public", publicRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !database) {
    return;
  }

  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "announcement_bar"));

  const audits = await database
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(eq(auditLog.adminUserId, state.adminId));

  if (audits.length > 0) {
    await database.delete(auditLog).where(
      inArray(
        auditLog.id,
        audits.map((row) => row.id),
      ),
    );
  }

  await database.delete(adminUsers).where(eq(adminUsers.id, state.adminId));

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }

  await client?.end();
  client = null;
  database = null;
});

describeWithDatabase("admin announcement bar", () => {
  it("starts empty and disabled", async () => {
    const config = await getAdmin();

    expect(config).toMatchObject({
      enabled: false,
      message: "",
      style: "gold",
    });
  });

  it("saves an enabled message, audit-logs it and exposes it publicly", async () => {
    const response = await patchAdmin({
      enabled: true,
      message: "New season pieces have arrived",
      link_label: "Shop new",
      link_path: "/new",
      style: "walnut",
      starts_at: null,
      ends_at: null,
    });

    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved).toMatchObject({
      enabled: true,
      message: "New season pieces have arrived",
      link_path: "/new",
      style: "walnut",
    });

    const publicSettings = await getPublicSettings();
    expect(publicSettings.announcement).toMatchObject({
      message: "New season pieces have arrived",
      style: "walnut",
    });

    const rows = await database!
      .select({ details: auditLog.details })
      .from(auditLog)
      .where(eq(auditLog.adminUserId, state.adminId));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.details)).toBe(true);
  });

  it("rejects external links", async () => {
    const response = await patchAdmin({
      link_path: "https://example.com/sale",
    });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.fields?.link_path).toBeTruthy();
  });

  it("hides the bar after its end date", async () => {
    const response = await patchAdmin({
      enabled: true,
      message: "This offer has ended",
      ends_at: "2020-01-01T00:00:00.000Z",
    });

    expect(response.status).toBe(200);

    const publicSettings = await getPublicSettings();
    expect(publicSettings.announcement).toBeNull();
  });
});
