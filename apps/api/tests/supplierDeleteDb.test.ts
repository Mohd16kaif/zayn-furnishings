import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Database } from "../src/db/client";
import {
  adminUsers,
  auditLog,
  orderItems,
  orders,
  productImages,
  products,
  suppliers,
} from "../src/db/schema";
import {
  deleteSupplierProducts,
  previewSupplierDelete,
} from "../src/lib/supplierDelete";
import {
  base32Encode,
  currentTotpStep,
  encryptAdminSecret,
  generateTotpCodeAtStep,
  generateTotpSecret,
} from "../src/lib/totp";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const AUTH_SECRET = `supplier-delete-db-secret-${"x".repeat(20)}`;
const totpSecret = generateTotpSecret();

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
let testNow = new Date("2026-12-30T12:00:00.000Z");
const supplierIds: string[] = [];
const productIds: string[] = [];
const orderIds: string[] = [];

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

async function createSupplier(name: string) {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `${name} ${uniqueLabel()}` })
    .returning();

  supplierIds.push(supplier.id);

  return supplier;
}

async function createProduct(options: {
  supplierId: string;
  status: "draft" | "active" | "archived";
  sourceFileName?: string | null;
  sourceRowNumber?: number | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: `Delete product ${label}`,
      slug: `delete-product-${label}`,
      sku: `DEL-${label}`,
      priceCents: 2000,
      supplierCostCents: 1000,
      status: options.status,
      supplierId: options.supplierId,
      sourceFileName: options.sourceFileName ?? null,
      sourceRowNumber: options.sourceRowNumber ?? null,
    })
    .returning();

  productIds.push(product.id);

  return product;
}

async function addImage(
  productId: string,
  storagePath: string,
  url = `/media/${storagePath}`,
) {
  const [image] = await database
    .insert(productImages)
    .values({
      productId,
      url,
      storagePath,
      altText: "Test photo",
    })
    .returning();

  return image;
}

async function addOrder(productId: string, productName: string) {
  const [order] = await database
    .insert(orders)
    .values({
      email: `delete-order-${uniqueLabel()}@example.com`,
      subtotalCents: 2000,
      totalCents: 2000,
    })
    .returning();

  orderIds.push(order.id);

  await database.insert(orderItems).values({
    orderId: order.id,
    productId,
    nameSnapshot: productName,
    skuSnapshot: "ORDERED-1",
    unitPriceCents: 2000,
    quantity: 1,
    lineTotalCents: 2000,
  });

  return order;
}

function codeAt(now: Date): string {
  return generateTotpCodeAtStep(
    totpSecret,
    currentTotpStep(now),
  );
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);

  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `supplier-delete-${uniqueLabel()}@example.com`,
      role: "owner",
      isActive: true,
      totpEnabledAt: new Date("2026-01-01T00:00:00.000Z"),
      totpSecretEncrypted: encryptAdminSecret(
        base32Encode(totpSecret),
        AUTH_SECRET,
      ),
      dangerTotpLastStep: null,
    })
    .returning();

  adminId = admin.id;
});

beforeEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  testNow = new Date(testNow.getTime() + 60_000);
  await database
    .update(adminUsers)
    .set({
      dangerTotpLastStep: null,
      totpEnabledAt: new Date("2026-01-01T00:00:00.000Z"),
      totpSecretEncrypted: encryptAdminSecret(
        base32Encode(totpSecret),
        AUTH_SECRET,
      ),
    })
    .where(eq(adminUsers.id, adminId));
});

afterEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  if (orderIds.length > 0) {
    await database.delete(orders).where(inArray(orders.id, orderIds));
    orderIds.length = 0;
  }

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
    productIds.length = 0;
  }

  if (supplierIds.length > 0) {
    await database
      .delete(suppliers)
      .where(inArray(suppliers.id, supplierIds));
    supplierIds.length = 0;
  }

  if (adminId) {
    await database
      .delete(auditLog)
      .where(eq(auditLog.adminUserId, adminId));
  }
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (adminId) {
    await database.delete(adminUsers).where(eq(adminUsers.id, adminId));
  }

  await client.end();
});

describeWithDatabase("delete products by supplier", () => {
  it("deletes matching file products, keeps ordered products unpublished, and preserves shared files and other suppliers", async () => {
    const targetSupplier = await createSupplier("Target Supplier");
    const otherSupplier = await createSupplier("Other Supplier");
    const uniquePath = `products/${randomBytes(16).toString("hex")}/unique.webp`;
    const sharedPath = `products/${randomBytes(16).toString("hex")}/shared.webp`;
    const deleted = await createProduct({
      supplierId: targetSupplier.id,
      status: "active",
      sourceFileName: "batch.xlsx",
      sourceRowNumber: 2,
    });
    const ordered = await createProduct({
      supplierId: targetSupplier.id,
      status: "active",
      sourceFileName: "batch.xlsx",
      sourceRowNumber: 3,
    });
    const otherFile = await createProduct({
      supplierId: targetSupplier.id,
      status: "active",
      sourceFileName: "other.xlsx",
      sourceRowNumber: 2,
    });
    const otherSupplierProduct = await createProduct({
      supplierId: otherSupplier.id,
      status: "active",
      sourceFileName: "batch.xlsx",
      sourceRowNumber: 2,
    });

    await addImage(deleted.id, uniquePath);
    await addImage(ordered.id, sharedPath);
    await addImage(otherSupplierProduct.id, sharedPath);
    const order = await addOrder(ordered.id, ordered.name);
    const preview = await previewSupplierDelete(database, {
      supplierId: targetSupplier.id,
      mode: "file",
      fileName: "batch.xlsx",
    });

    expect(preview.counts).toEqual({
      matched: 2,
      will_delete: 1,
      will_unpublish: 1,
      ordered: 1,
      photos: 2,
    });

    const removedPaths: string[] = [];
    const result = await deleteSupplierProducts(database, {
      adminId,
      supplierId: targetSupplier.id,
      mode: "file",
      fileName: "batch.xlsx",
      confirmationName: targetSupplier.name,
      code: codeAt(testNow),
      authSecret: AUTH_SECRET,
      now: testNow,
      deleteFiles: async (paths) => {
        removedPaths.push(...paths);
      },
    });

    expect(result).toMatchObject({
      deleted_count: 1,
      unpublished_count: 1,
      counts: {
        matched: 2,
        removed_photo_rows: 2,
        removed_files: 1,
      },
    });
    expect(removedPaths).toEqual([uniquePath]);

    const remaining = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          deleted.id,
          ordered.id,
          otherFile.id,
          otherSupplierProduct.id,
        ]),
      );
    const byId = new Map(remaining.map((row) => [row.id, row]));

    expect(byId.has(deleted.id)).toBe(false);
    expect(byId.get(ordered.id)?.status).toBe("draft");
    expect(byId.get(otherFile.id)?.status).toBe("active");
    expect(byId.get(otherSupplierProduct.id)?.status).toBe("active");

    const orderedImages = await database
      .select()
      .from(productImages)
      .where(eq(productImages.productId, ordered.id));
    const otherImages = await database
      .select()
      .from(productImages)
      .where(eq(productImages.productId, otherSupplierProduct.id));

    expect(orderedImages).toHaveLength(0);
    expect(otherImages).toHaveLength(1);

    const [orderItem] = await database
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));

    expect(orderItem?.productId).toBe(ordered.id);

    const audits = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.adminUserId, adminId));

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "product.supplier_delete",
      entity: "supplier",
      entityId: targetSupplier.id,
    });
    expect(audits[0].details).toMatchObject({
      supplier_id: targetSupplier.id,
      mode: "file",
      file_name: "batch.xlsx",
      matched_count: 2,
      deleted_count: 1,
      unpublished_count: 1,
    });
  });

  it("deletes all products for one supplier without touching other suppliers", async () => {
    const targetSupplier = await createSupplier("Target Supplier");
    const otherSupplier = await createSupplier("Other Supplier");
    const first = await createProduct({
      supplierId: targetSupplier.id,
      status: "active",
      sourceFileName: "a.xlsx",
    });
    const second = await createProduct({
      supplierId: targetSupplier.id,
      status: "draft",
      sourceFileName: "b.xlsx",
    });
    const other = await createProduct({
      supplierId: otherSupplier.id,
      status: "active",
      sourceFileName: "a.xlsx",
    });
    const result = await deleteSupplierProducts(database, {
      adminId,
      supplierId: targetSupplier.id,
      mode: "all",
      confirmationName: targetSupplier.name.toLowerCase(),
      code: codeAt(testNow),
      authSecret: AUTH_SECRET,
      now: testNow,
      deleteFiles: async () => undefined,
    });

    expect(result.deleted_count).toBe(2);
    expect(result.unpublished_count).toBe(0);

    const remaining = await database
      .select()
      .from(products)
      .where(inArray(products.id, [first.id, second.id, other.id]));

    expect(remaining.map((row) => row.id)).toEqual([other.id]);
  });

  it("rejects a wrong supplier name and a wrong authenticator code", async () => {
    const supplier = await createSupplier("Target Supplier");
    const product = await createProduct({
      supplierId: supplier.id,
      status: "active",
      sourceFileName: "a.xlsx",
    });
    const code = codeAt(testNow);

    await expect(
      deleteSupplierProducts(database, {
        adminId,
        supplierId: supplier.id,
        mode: "all",
        confirmationName: "Wrong Supplier",
        code,
        authSecret: AUTH_SECRET,
        now: testNow,
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      deleteSupplierProducts(database, {
        adminId,
        supplierId: supplier.id,
        mode: "all",
        confirmationName: supplier.name,
        code: code === "000000" ? "111111" : "000000",
        authSecret: AUTH_SECRET,
        now: testNow,
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const [existing] = await database
      .select()
      .from(products)
      .where(eq(products.id, product.id));

    expect(existing).toBeDefined();

    await deleteSupplierProducts(database, {
      adminId,
      supplierId: supplier.id,
      mode: "all",
      confirmationName: supplier.name,
      code,
      authSecret: AUTH_SECRET,
      now: testNow,
      deleteFiles: async () => undefined,
    });

    const next = await createProduct({
      supplierId: supplier.id,
      status: "active",
      sourceFileName: "b.xlsx",
    });

    await expect(
      deleteSupplierProducts(database, {
        adminId,
        supplierId: supplier.id,
        mode: "all",
        confirmationName: supplier.name,
        code,
        authSecret: AUTH_SECRET,
        now: testNow,
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const [stillThere] = await database
      .select()
      .from(products)
      .where(eq(products.id, next.id));

    expect(stillThere).toBeDefined();
  });
});
