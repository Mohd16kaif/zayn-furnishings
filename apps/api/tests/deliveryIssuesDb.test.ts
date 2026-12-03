import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  adminUsers,
  auditLog,
  deliveryIssues,
  orders,
} from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
  process.env.MEDIA_PUBLIC_BASE_URL = "https://media.example.test";
}

const state = vi.hoisted(() => ({
  role: "staff" as "owner" | "staff",
  adminId: "",
  email: "issues-admin@example.com",
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: state.adminId,
      role: state.role,
      email: state.email,
      name: "Issues Admin",
    };
    next();
  },
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4////fwAJ+wP9CNHoHgAAAABJRU5ErkJggg==",
  "base64",
);

let server: Server | null = null;
let baseUrl = "";
let client: PostgresClient | null = null;
let database: Database | null = null;
let mediaDir = "";
let orderId = "";
let orderNumber = "";

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  mediaDir = await mkdtemp(path.join(tmpdir(), "zayn-issue-media-"));
  process.env.MEDIA_DIR = mediaDir;

  const { adminOrdersRouter } = await import("../src/routes/adminOrders");

  const app = express();
  app.use(express.json());
  app.use("/admin", adminOrdersRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);

  const suffix = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const adminEmail = `issues-admin-${suffix}@example.com`;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: adminEmail,
      name: "Issues Admin",
      role: "owner",
    })
    .returning({ id: adminUsers.id });

  state.adminId = admin.id;
  state.email = adminEmail;

  const [order] = await database
    .insert(orders)
    .values({
      email: `issues-order-${suffix}@example.com`,
      status: "paid",
      shippingName: "Issue Customer",
      subtotalCents: 1000,
      totalCents: 1000,
    })
    .returning({ id: orders.id, orderNumber: orders.orderNumber });

  orderId = order.id;
  orderNumber = order.orderNumber;
});

beforeEach(async () => {
  if (database) {
    await database
      .delete(deliveryIssues)
      .where(eq(deliveryIssues.orderId, orderId));
    await database.delete(auditLog).where(eq(auditLog.entityId, orderId));
  }
});

afterAll(async () => {
  if (database) {
    await database.delete(auditLog).where(eq(auditLog.entityId, orderId));
    await database.delete(orders).where(eq(orders.id, orderId));
    await database
      .delete(adminUsers)
      .where(eq(adminUsers.id, state.adminId));
  }

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  if (client) {
    await client.end();
  }

  if (mediaDir) {
    await rm(mediaDir, { recursive: true, force: true });
  }

  const { connection } = await import("../src/db/client");
  await connection?.end();
});

function issueUrl(issueId?: string, suffix = ""): string {
  const base = `${baseUrl}/admin/orders/${encodeURIComponent(
    orderNumber,
  )}/issues`;

  return `${base}${issueId ? `/${issueId}${suffix}` : ""}`;
}

async function createIssue() {
  const response = await fetch(issueUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "damaged",
      description: "The leg arrived chipped.",
      resolution: "repair",
    }),
  });

  expect(response.status).toBe(201);

  return response.json();
}

async function patchIssue(issueId: string, body: unknown) {
  return fetch(issueUrl(issueId), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function auditRows() {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  return database
    .select({ action: auditLog.action, details: auditLog.details })
    .from(auditLog)
    .where(eq(auditLog.entityId, orderId));
}

describeWithDatabase("delivery issue log", () => {
  it("lets staff add, edit, resolve and reopen an issue with audit entries", async () => {
    state.role = "staff";

    const created = await createIssue();

    expect(created).toMatchObject({
      type: "damaged",
      description: "The leg arrived chipped.",
      resolution: "repair",
      status: "open",
      resolved_at: null,
      created_by: {
        name: "Issues Admin",
        email: state.email,
      },
    });

    const edited = await patchIssue(created.id, {
      description: "The leg arrived cracked.",
      resolution: "replacement_part",
    });
    const editedBody = await edited.json();

    expect(edited.status).toBe(200);
    expect(editedBody).toMatchObject({
      description: "The leg arrived cracked.",
      resolution: "replacement_part",
    });

    const resolved = await patchIssue(created.id, {
      status: "resolved",
    });
    const resolvedBody = await resolved.json();

    expect(resolved.status).toBe(200);
    expect(resolvedBody.status).toBe("resolved");
    expect(resolvedBody.resolved_at).not.toBeNull();

    const reopened = await patchIssue(created.id, {
      status: "open",
    });
    const reopenedBody = await reopened.json();

    expect(reopened.status).toBe(200);
    expect(reopenedBody.status).toBe("open");
    expect(reopenedBody.resolved_at).toBeNull();

    const actions = (await auditRows()).map((row) => row.action);

    expect(
      actions.filter(
        (action) => action === "order.delivery_issue_created",
      ),
    ).toHaveLength(1);
    expect(
      actions.filter(
        (action) => action === "order.delivery_issue_updated",
      ).length,
    ).toBeGreaterThanOrEqual(3);

    const list = await fetch(issueUrl());
    const listBody = await list.json();

    expect(list.status).toBe(200);
    expect(listBody.issues).toHaveLength(1);
    expect(listBody.issues[0].created_by.email).toBe(state.email);
  });

  it("validates the required description and maximum length", async () => {
    state.role = "staff";

    const empty = await fetch(issueUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "other",
        description: "   ",
        resolution: "not_decided",
      }),
    });
    const tooLong = await fetch(issueUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "other",
        description: "x".repeat(2001),
        resolution: "not_decided",
      }),
    });

    expect(empty.status).toBe(400);
    expect(tooLong.status).toBe(400);
  });

  it("allows only the owner to delete an issue", async () => {
    const created = await createIssue();

    state.role = "staff";
    const staffDelete = await fetch(issueUrl(created.id), {
      method: "DELETE",
    });

    expect(staffDelete.status).toBe(403);

    state.role = "owner";
    const ownerDelete = await fetch(issueUrl(created.id), {
      method: "DELETE",
    });

    expect(ownerDelete.status).toBe(200);

    const list = await fetch(issueUrl());
    const listBody = await list.json();

    expect(listBody.issues).toHaveLength(0);
    expect(
      (await auditRows()).some(
        (row) => row.action === "order.delivery_issue_deleted",
      ),
    ).toBe(true);
  });

  it("accepts valid photos, rejects non-images and removes a photo", async () => {
    state.role = "staff";

    const created = await createIssue();
    const form = new FormData();

    form.append(
      "files",
      new Blob([PNG_1X1], { type: "image/png" }),
      "tiny.png",
    );

    const upload = await fetch(issueUrl(created.id, "/photos"), {
      method: "POST",
      body: form,
    });
    const uploadBody = await upload.json();

    expect(upload.status).toBe(201);
    expect(uploadBody).toHaveLength(1);
    expect(uploadBody[0].url).toContain(
      "/media/delivery-issues/",
    );
    expect(
      await readdir(path.join(mediaDir, "delivery-issues", created.id)),
    ).toHaveLength(1);

    const invalidForm = new FormData();

    invalidForm.append(
      "files",
      new Blob(["not an image"], { type: "text/plain" }),
      "notes.txt",
    );

    const invalid = await fetch(issueUrl(created.id, "/photos"), {
      method: "POST",
      body: invalidForm,
    });

    expect(invalid.status).toBe(400);

    const removed = await fetch(
      issueUrl(created.id, `/photos/${uploadBody[0].id}`),
      { method: "DELETE" },
    );

    expect(removed.status).toBe(200);
    expect(
      (
        await auditRows()
      ).some(
        (row) => row.action === "order.delivery_issue_photo_deleted",
      ),
    ).toBe(true);

    const list = await fetch(issueUrl());
    const listBody = await list.json();

    expect(listBody.issues[0].photos).toHaveLength(0);
  });
});
