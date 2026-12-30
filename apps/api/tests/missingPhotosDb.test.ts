import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import type { Database } from "../src/db/client";
import { productImages, products, suppliers } from "../src/db/schema";
import {
  listImportFiles,
  listMissingPhotos,
  missingPhotosCsv,
} from "../src/lib/missingPhotos";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
const supplierIds: string[] = [];
const productIds: string[] = [];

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
  sourceFileName?: string | null;
  sourceRowNumber?: number | null;
  failureCode?: string | null;
  failureMessage?: string | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: `Missing photo product ${label}`,
      slug: `missing-photo-product-${label}`,
      sku: `MP-${label}`,
      priceCents: 2000,
      status: "draft",
      supplierId: options.supplierId,
      sourceFileName: options.sourceFileName ?? null,
      sourceRowNumber: options.sourceRowNumber ?? null,
      importedAt: options.sourceFileName ? new Date() : null,
      imageDownloadFailureCode: options.failureCode ?? null,
      imageDownloadFailureMessage: options.failureMessage ?? null,
      imageDownloadFailedAt: options.failureCode ? new Date() : null,
    })
    .returning();

  productIds.push(product.id);

  return product;
}

beforeAll(() => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
});

afterEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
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
});

afterAll(async () => {
  if (client) {
    await client.end();
  }
});

describeWithDatabase("missing photos list", () => {
  it("filters by supplier and file and explains legacy files and failed downloads", async () => {
    const homelegance = await createSupplier("Homelegance");
    const otherSupplier = await createSupplier("Other Supplier");
    const legacy = await createProduct({
      supplierId: homelegance.id,
      sourceFileName: null,
      sourceRowNumber: null,
    });
    const failed = await createProduct({
      supplierId: homelegance.id,
      sourceFileName: "homelegance.xlsx",
      sourceRowNumber: 4,
      failureCode: "not_found",
      failureMessage: "Image URL returned 404",
    });
    const withPhoto = await createProduct({
      supplierId: homelegance.id,
      sourceFileName: "homelegance.xlsx",
      sourceRowNumber: 5,
    });
    const other = await createProduct({
      supplierId: otherSupplier.id,
      sourceFileName: "other.xlsx",
      sourceRowNumber: 2,
    });

    await database.insert(productImages).values({
      productId: withPhoto.id,
      url: "/media/photo.webp",
      altText: "Photo",
    });

    const allMissing = await listMissingPhotos(database, {
      supplierId: homelegance.id,
    });

    expect(allMissing.map((item) => item.id).sort()).toEqual(
      [legacy.id, failed.id].sort(),
    );

    const legacyItem = allMissing.find((item) => item.id === legacy.id);
    const failedItem = allMissing.find((item) => item.id === failed.id);

    expect(legacyItem).toMatchObject({
      file: "file unknown",
      source_file_name: null,
      row: null,
      reason: "no_photo",
      reason_label: "No photo",
    });
    expect(failedItem).toMatchObject({
      file: "homelegance.xlsx",
      source_file_name: "homelegance.xlsx",
      row: 4,
      reason: "download_failed",
      reason_label: "Download failed",
      failure_message: "Image URL returned 404",
    });

    const filteredByFile = await listMissingPhotos(database, {
      supplierId: homelegance.id,
      file: "homelegance.xlsx",
    });

    expect(filteredByFile.map((item) => item.id)).toEqual([failed.id]);

    const unknownFile = await listMissingPhotos(database, {
      supplierId: homelegance.id,
      file: "__unknown__",
    });

    expect(unknownFile.map((item) => item.id)).toEqual([legacy.id]);

    const allForOther = await listMissingPhotos(database, {
      supplierId: otherSupplier.id,
    });

    expect(allForOther.map((item) => item.id)).toEqual([other.id]);
    expect(
      allMissing.some((item) => item.id === other.id),
    ).toBe(false);

    const files = await listImportFiles(database, homelegance.id);

    expect(files).toEqual(
      expect.arrayContaining([
        { value: "__unknown__", label: "file unknown", count: 1 },
        { value: "homelegance.xlsx", label: "homelegance.xlsx", count: 2 },
      ]),
    );

    const csv = missingPhotosCsv(allMissing);

    expect(csv).toContain("sku,name,supplier,file,row,reason");
    expect(csv).toContain("file unknown");
    expect(csv).toContain("download failed");
  });
});
