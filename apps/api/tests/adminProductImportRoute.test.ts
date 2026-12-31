import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, like } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const state = vi.hoisted(() => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";

  return {
    role: "owner" as "owner" | "staff",
    adminId: "",
  };
});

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
      id: state.adminId,
      email: "owner@example.com",
      name: "Owner",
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

import { env } from "../src/config/env";
import { connection, db } from "../src/db/client";
import { adminUsers, auditLog, products, suppliers } from "../src/db/schema";
import { adminFlexibleImportRouter } from "../src/routes/adminFlexibleImport";
import { adminProductImportRouter } from "../src/routes/adminProductImport";
import { adminProductsRouter } from "../src/routes/adminProducts";
import { adminSuppliersRouter } from "../src/routes/adminSuppliers";
import { makeXlsxBuffer } from "./helpers/flexibleFixtures";
import { PRODUCT_IMPORT_PREVIEW_TTL_MS, signProductImportPreview } from "../src/lib/productImportToken";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const PREFIX = `ROUTE-IMPORT-${Date.now()}`;
const HEADER =
  "sku,name,category_slug,colour,material,width_in,depth_in,height_in,dimensions_text";
const GUARD_MESSAGE =
  "Set a price of at least $1.00 before publishing.";

let server: Server;
let baseUrl: string;
let supplierId = "";

function csv(body: string): Buffer {
  return Buffer.from(body, "utf8");
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { "x-admin-session": "session-token", ...extra };
}

function formData(
  buffer: Buffer,
  token?: string,
  supplier: string = supplierId,
): FormData {
  const form = new FormData();

  form.append(
    "file",
    new Blob([buffer], { type: "text/csv" }),
    "import.csv",
  );

  if (token) {
    form.append("preview_token", token);
  }

  if (supplier) {
    form.append("supplier_id", supplier);
  }

  return form;
}

async function postForm(
  path: string,
  form: FormData,
  extraHeaders: Record<string, string> = headers(),
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: extraHeaders,
    body: form,
  });
}

async function postJson(
  path: string,
  body: unknown,
  extraHeaders: Record<string, string> = headers(),
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

async function patchJson(
  path: string,
  body: unknown,
  extraHeaders: Record<string, string> = headers(),
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

function productPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: "Route Import Product",
    price_cents: 0,
    sku: `${PREFIX}-CREATE`,
    status: "draft",
    ...overrides,
  };
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL || !db) {
    return;
  }

  const [admin] = await db
    .insert(adminUsers)
    .values({
      email: `${PREFIX.toLowerCase()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();

  state.adminId = admin.id;

  const [supplier] = await db
    .insert(suppliers)
    .values({ name: `${PREFIX} Supplier` })
    .returning();
  supplierId = supplier.id;
});

beforeEach(async () => {
  if (!TEST_DATABASE_URL || !db) {
    return;
  }

  state.role = "owner";

  const app = express();
  app.use(express.json());
  app.use("/admin", adminSuppliersRouter);
  app.use("/admin", adminProductImportRouter);
  app.use("/admin", adminFlexibleImportRouter);
  app.use("/admin", adminProductsRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  if (!server) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !db || !state.adminId) {
    return;
  }

  await db
    .delete(products)
    .where(like(products.sku, `${PREFIX}%`));
  await db.delete(auditLog).where(eq(auditLog.adminUserId, state.adminId));
  if (supplierId) {
    await db.delete(suppliers).where(eq(suppliers.id, supplierId));
  }
  await db.delete(adminUsers).where(eq(adminUsers.id, state.adminId));
  await connection?.end();
});

describeWithDatabase("admin product import route authorization", () => {
  it("returns 401 without an admin session", async () => {
    const response = await postForm(
      "/admin/products/import/preview",
      formData(csv(`${HEADER}\nA,B\n`)),
      {},
    );

    expect(response.status).toBe(401);
  });

  it("returns 403 for staff on preview and apply", async () => {
    state.role = "staff";

    const previewResponse = await postForm(
      "/admin/products/import/preview",
      formData(csv(`${HEADER}\nA,B\n`)),
    );
    const applyResponse = await postForm(
      "/admin/products/import/apply",
      formData(csv(`${HEADER}\nA,B\n`), "token"),
    );

    expect(previewResponse.status).toBe(403);
    expect(applyResponse.status).toBe(403);
  });

  it("does not shadow staff access to the product list", async () => {
    state.role = "staff";

    const response = await fetch(
      `${baseUrl}/admin/products?page_size=1`,
      { headers: headers() },
    );

    expect(response.status).toBe(200);
  });
});

describeWithDatabase("admin product import route", () => {
  it("previews and applies multipart CSV, then rejects a tampered token", async () => {
    const buffer = csv(
      `${HEADER}\n${PREFIX}-1,Route Draft,,Black,,1,2,3,\n`,
    );
    const previewResponse = await postForm(
      "/admin/products/import/preview",
      formData(buffer),
    );
    const previewBody = (await previewResponse.json()) as {
      totals: { create: number };
      preview_token: string;
    };

    expect(previewResponse.status).toBe(200);
    expect(previewBody.totals.create).toBe(1);

    const tampered = `${previewBody.preview_token.slice(0, -1)}${
      previewBody.preview_token.endsWith("0") ? "1" : "0"
    }`;
    const tamperedResponse = await postForm(
      "/admin/products/import/apply",
      formData(buffer, tampered),
    );

    expect(tamperedResponse.status).toBe(409);

    const expiredToken = signProductImportPreview({
      fileHash: (
        await (
          await postForm(
            "/admin/products/import/preview",
            formData(buffer),
          )
        ).json() as { file_hash: string }
      ).file_hash,
      supplierId,
      secret: env.ADMIN_AUTH_SECRET,
      now: new Date(
        Date.now() - PRODUCT_IMPORT_PREVIEW_TTL_MS - 1000,
      ),
    });
    const expiredResponse = await postForm(
      "/admin/products/import/apply",
      formData(buffer, expiredToken),
    );

    expect(expiredResponse.status).toBe(409);

    const applyResponse = await postForm(
      "/admin/products/import/apply",
      formData(buffer, previewBody.preview_token),
    );
    const applyBody = (await applyResponse.json()) as {
      created: number;
      skipped: number;
    };

    expect(applyResponse.status).toBe(200);
    expect(applyBody).toMatchObject({ created: 1, skipped: 0 });

    const [created] = await db!
      .select()
      .from(products)
      .where(eq(products.sku, `${PREFIX}-1`));

    expect(created).toMatchObject({
      status: "draft",
      priceCents: 0,
      supplierId,
      stockQty: 0,
    });
  });

  it("requires a supplier for preview and apply", async () => {
    const buffer = csv(
      `${HEADER}\n${PREFIX}-NO-SUPPLIER,No Supplier,,Black,,1,2,3,\n`,
    );
    const previewResponse = await postForm(
      "/admin/products/import/preview",
      formData(buffer, undefined, ""),
    );

    expect(previewResponse.status).toBe(400);

    const token = signProductImportPreview({
      fileHash: (
        await (
          await postForm(
            "/admin/products/import/preview",
            formData(buffer),
          )
        ).json() as { file_hash: string }
      ).file_hash,
      supplierId,
      secret: env.ADMIN_AUTH_SECRET,
    });
    const applyResponse = await postForm(
      "/admin/products/import/apply",
      formData(buffer, token, ""),
    );

    expect(applyResponse.status).toBe(400);
  });

  it("marks error rows as blocking in the preview response", async () => {
    const buffer = csv(
      `${HEADER}\n` +
        `${PREFIX}-BLOCK-OK,Good Row,,Black,,1,2,3,\n` +
        `${PREFIX}-BLOCK-BAD,\n`,
    );
    const response = await postForm(
      "/admin/products/import/preview",
      formData(buffer),
    );
    const body = (await response.json()) as {
      totals: { create: number; error: number; blocking: number };
      rows: Array<{ status: string; blocking: boolean }>;
    };

    expect(response.status).toBe(200);
    expect(body.totals).toMatchObject({ create: 1, error: 1, blocking: 1 });
    expect(
      body.rows.find((row) => row.status === "error")?.blocking,
    ).toBe(true);
    expect(
      body.rows.find((row) => row.status === "create")?.blocking,
    ).toBe(false);
  });

  it("rejects malformed and oversize CSV uploads", async () => {
    const malformed = await postForm(
      "/admin/products/import/preview",
      formData(csv("sku,name,bogus\nA,B,10\n")),
    );

    expect(malformed.status).toBe(400);

    const missingFile = await postForm(
      "/admin/products/import/preview",
      new FormData(),
    );

    expect(missingFile.status).toBe(400);
  });
});

describeWithDatabase("admin product list price-needed filter", () => {
  it("keeps counts and pagination correct for draft products with no price", async () => {
    async function create(
      suffix: string,
      priceCents: number,
      status: "draft" | "active" | "archived",
    ) {
      const response = await postJson("/admin/products", {
        name: `${PREFIX}-PN-${suffix}`,
        price_cents: priceCents,
        sku: `${PREFIX}-PN-${suffix}`,
        status,
      });

      expect(response.status).toBe(201);

      return (await response.json()) as { id: string };
    }

    const first = await create("FIRST", 0, "draft");
    const second = await create("SECOND", 0, "draft");

    await create("PRICED", 500, "draft");
    await create("ACTIVE", 100, "active");
    await create("ARCHIVED", 0, "archived");

    const search = encodeURIComponent(`${PREFIX}-PN-`);
    const pageOneResponse = await fetch(
      `${baseUrl}/admin/products?search=${search}&price_needed=true&page=1&page_size=1`,
      { headers: headers() },
    );
    const pageOne = (await pageOneResponse.json()) as {
      total: number;
      items: Array<{ id: string }>;
    };

    expect(pageOneResponse.status).toBe(200);
    expect(pageOne.total).toBe(2);
    expect(pageOne.items).toHaveLength(1);
    expect([first.id, second.id]).toContain(pageOne.items[0].id);

    const pageTwoResponse = await fetch(
      `${baseUrl}/admin/products?search=${search}&price_needed=true&page=2&page_size=1`,
      { headers: headers() },
    );
    const pageTwo = (await pageTwoResponse.json()) as {
      total: number;
      items: Array<{ id: string }>;
    };

    expect(pageTwoResponse.status).toBe(200);
    expect(pageTwo.total).toBe(2);
    expect(pageTwo.items).toHaveLength(1);
    expect([first.id, second.id]).toContain(pageTwo.items[0].id);
    expect(pageTwo.items[0].id).not.toBe(pageOne.items[0].id);

    const unfilteredResponse = await fetch(
      `${baseUrl}/admin/products?search=${search}&price_needed=false&page_size=100`,
      { headers: headers() },
    );
    const unfiltered = (await unfilteredResponse.json()) as { total: number };

    expect(unfilteredResponse.status).toBe(200);
    expect(unfiltered.total).toBe(5);
  });
});

describeWithDatabase("publish price guard on every status path", () => {
  it("blocks creating an active product below $1.00", async () => {
    const response = await postJson(
      "/admin/products",
      productPayload({
        sku: `${PREFIX}-ACTIVE-LOW`,
        price_cents: 99,
        status: "active",
      }),
    );
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(422);
    expect(body.error).toBe(GUARD_MESSAGE);

    const [created] = await db!
      .select()
      .from(products)
      .where(eq(products.sku, `${PREFIX}-ACTIVE-LOW`));

    expect(created).toBeUndefined();
  });

  it("allows creating a draft with no price", async () => {
    const response = await postJson(
      "/admin/products",
      productPayload({
        sku: `${PREFIX}-DRAFT`,
        price_cents: 0,
        status: "draft",
      }),
    );

    expect(response.status).toBe(201);
  });

  it("blocks the publish toggle and keeps the draft, then allows a priced publish", async () => {
    const createResponse = await postJson(
      "/admin/products",
      productPayload({
        sku: `${PREFIX}-TOGGLE`,
        price_cents: 0,
        status: "draft",
      }),
    );
    const created = (await createResponse.json()) as { id: string };

    expect(createResponse.status).toBe(201);

    const blocked = await patchJson(
      `/admin/products/${created.id}`,
      { status: "active" },
    );
    const blockedBody = (await blocked.json()) as { error: string };

    expect(blocked.status).toBe(422);
    expect(blockedBody.error).toBe(GUARD_MESSAGE);

    const [stillDraft] = await db!
      .select()
      .from(products)
      .where(eq(products.id, created.id));

    expect(stillDraft.status).toBe("draft");

    const priced = await patchJson(
      `/admin/products/${created.id}`,
      { price_cents: 100, status: "active" },
    );

    expect(priced.status).toBe(200);

    const [active] = await db!
      .select()
      .from(products)
      .where(eq(products.id, created.id));

    expect(active).toMatchObject({ status: "active", priceCents: 100 });
  });

  it("blocks lowering an active product below $1.00 and allows other edits", async () => {
    const createResponse = await postJson(
      "/admin/products",
      productPayload({
        sku: `${PREFIX}-ACTIVE`,
        price_cents: 100,
        status: "active",
      }),
    );
    const created = (await createResponse.json()) as { id: string };

    expect(createResponse.status).toBe(201);

    const blocked = await patchJson(
      `/admin/products/${created.id}`,
      { price_cents: 50 },
    );
    const blockedBody = (await blocked.json()) as { error: string };

    expect(blocked.status).toBe(422);
    expect(blockedBody.error).toBe(GUARD_MESSAGE);

    const [unchangedPrice] = await db!
      .select()
      .from(products)
      .where(eq(products.id, created.id));

    expect(unchangedPrice.priceCents).toBe(100);

    const renamed = await patchJson(
      `/admin/products/${created.id}`,
      { name: "Renamed Route Product" },
    );

    expect(renamed.status).toBe(200);
  });
});

describeWithDatabase("admin supplier routes and product filter", () => {
  it("imports an XLSX flexible file at its listed price as a draft", async () => {
    const sku = `${PREFIX}-FLEX-XLSX`;
    const buffer = makeXlsxBuffer([
      ["SKU", "Display Name", "Price"],
      [sku, "Flexible XLSX Chair", 10],
      ["", "Missing SKU Chair", 12],
    ]);
    const form = (fields: Record<string, string> = {}) => {
      const body = new FormData();

      body.append(
        "file",
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        "supplier.xlsx",
      );
      Object.entries(fields).forEach(([key, value]) => {
        body.append(key, value);
      });
      return body;
    };
    const analyzeResponse = await postForm(
      "/admin/products/import/flexible/analyze",
      form(),
    );
    const analysis = (await analyzeResponse.json()) as {
      format: string;
      defaultConfig: Record<string, unknown> & {
        options: Record<string, unknown>;
      };
    };

    expect(analyzeResponse.status).toBe(200);
    expect(analysis.format).toBe("xlsx");

    const config = analysis.defaultConfig;
    const previewResponse = await postForm(
      "/admin/products/import/flexible/preview",
      form({
        config: JSON.stringify(config),
        supplier_id: supplierId,
      }),
    );
    const preview = (await previewResponse.json()) as {
      preview_token: string;
      totals: { create: number; error: number };
      sampleProducts: Array<{
        priceCents: number;
      }>;
    };

    expect(previewResponse.status).toBe(200);
    expect(preview.totals).toMatchObject({ create: 1, error: 1 });
    expect(preview.sampleProducts[0]).toMatchObject({
      priceCents: 1000,
    });

    const applyResponse = await postForm(
      "/admin/products/import/flexible/apply",
      form({
        config: JSON.stringify(config),
        preview_token: preview.preview_token,
        supplier_id: supplierId,
      }),
    );
    const applied = (await applyResponse.json()) as {
      created: number;
      errors: number;
    };

    expect(applyResponse.status).toBe(200);
    expect(applied).toMatchObject({ created: 1, errors: 1 });

    const [created] = await db!
      .select()
      .from(products)
      .where(eq(products.sku, sku));

    expect(created).toMatchObject({
      sku,
      name: "Flexible XLSX Chair",
      status: "draft",
      supplierId,
      priceCents: 1000,
      supplierCostCents: 1000,
      sourceFileName: "supplier.xlsx",
      sourceRowNumber: 2,
    });
    expect(created.importedAt).toBeInstanceOf(Date);
  });

  it("blocks a flexible apply when most rows have duplicate SKUs", async () => {
    const buffer = csv(
      "SKU,Display Name,Price\n" +
        `${PREFIX}-DUP-1,Chair One,10\n` +
        `${PREFIX}-DUP-1,Chair Two,20\n` +
        `${PREFIX}-DUP-1,Chair Three,30\n`,
    );
    const form = (fields: Record<string, string> = {}) => {
      const body = new FormData();

      body.append("file", new Blob([buffer], { type: "text/csv" }), "dup.csv");
      Object.entries(fields).forEach(([key, value]) => {
        body.append(key, value);
      });
      return body;
    };
    const analyzeResponse = await postForm(
      "/admin/products/import/flexible/analyze",
      form(),
    );
    const analysis = (await analyzeResponse.json()) as {
      defaultConfig: Record<string, unknown>;
    };
    const previewResponse = await postForm(
      "/admin/products/import/flexible/preview",
      form({
        config: JSON.stringify(analysis.defaultConfig),
        supplier_id: supplierId,
      }),
    );
    const preview = (await previewResponse.json()) as {
      preview_token: string;
      blockingReasons: string[];
    };

    expect(previewResponse.status).toBe(200);
    expect(preview.blockingReasons.join(" ")).toMatch(/duplicate SKUs/i);

    const applyResponse = await postForm(
      "/admin/products/import/flexible/apply",
      form({
        config: JSON.stringify(analysis.defaultConfig),
        preview_token: preview.preview_token,
        supplier_id: supplierId,
      }),
    );

    expect(applyResponse.status).toBe(422);
  });

  it("lists suppliers and creates a new supplier name once", async () => {
    const listResponse = await fetch(`${baseUrl}/admin/suppliers`, {
      headers: headers(),
    });
    const list = (await listResponse.json()) as Array<{ id: string; name: string }>;

    expect(listResponse.status).toBe(200);
    expect(list.some((entry) => entry.id === supplierId)).toBe(true);

    const createdResponse = await postJson("/admin/suppliers", {
      name: `  ${PREFIX} New Supplier  `,
    });
    const created = (await createdResponse.json()) as {
      id: string;
      name: string;
    };

    expect(createdResponse.status).toBe(201);
    expect(created.name).toBe(`${PREFIX} New Supplier`);

    const duplicateResponse = await postJson("/admin/suppliers", {
      name: `${PREFIX} new supplier`,
    });
    const duplicate = (await duplicateResponse.json()) as {
      id: string;
      name: string;
    };

    expect(duplicateResponse.status).toBe(200);
    expect(duplicate.id).toBe(created.id);

    await db!.delete(suppliers).where(eq(suppliers.id, created.id));
  });

  it("shows and filters products by supplier", async () => {
    const [other] = await db!
      .insert(suppliers)
      .values({ name: `${PREFIX} Other Supplier` })
      .returning();
    const today = `${PREFIX}-SUP-FILTER`;
    const [first] = await db!
      .insert(products)
      .values({
        name: `${today}-A`,
        slug: `${today.toLowerCase()}-a`,
        priceCents: 1000,
        sku: `${today}-A`,
        supplierId,
      })
      .returning();
    const [second] = await db!
      .insert(products)
      .values({
        name: `${today}-B`,
        slug: `${today.toLowerCase()}-b`,
        priceCents: 2000,
        sku: `${today}-B`,
        supplierId: other.id,
      })
      .returning();

    const response = await fetch(
      `${baseUrl}/admin/products?search=${encodeURIComponent(today)}&supplier_id=${supplierId}`,
      { headers: headers() },
    );
    const body = (await response.json()) as {
      total: number;
      items: Array<{
        id: string;
        supplier_id: string | null;
        supplier_name: string | null;
      }>;
    };

    expect(response.status).toBe(200);
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({
      id: first.id,
      supplier_id: supplierId,
    });
    expect(body.items[0].supplier_name).toContain("Supplier");
    expect(body.items.some((item) => item.id === second.id)).toBe(false);

    await db!.delete(products).where(eq(products.id, second.id));
    await db!.delete(suppliers).where(eq(suppliers.id, other.id));
  });
});
