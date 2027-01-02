import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { cleanProductText } from "@zayn/shared";
import {
  adminUsers,
  categories,
  productNameCleanupBatches,
  productNameCleanupItems,
  products,
  suppliers,
} from "../db/schema";
import {
  HttpError,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";

export type ProductNameCleanupStatus =
  | "change"
  | "needs_review"
  | "unchanged";

export type ProductNameCleanupRow = {
  productId: string;
  sku: string | null;
  oldName: string;
  newName: string;
  oldDescription: string | null;
  newDescription: string | null;
  oldSeoTitle: string | null;
  newSeoTitle: string | null;
  oldSeoDescription: string | null;
  newSeoDescription: string | null;
  oldKeyFeatures: string[] | null;
  newKeyFeatures: string[] | null;
  status: ProductNameCleanupStatus;
  reviewIssues: string[];
};

export type ProductNameCleanupReviewGroup = {
  reason: string;
  count: number;
  examples: string[];
};

export type ProductNameCleanupPreview = {
  supplierId: string;
  supplierName: string;
  rows: ProductNameCleanupRow[];
  counts: {
    total: number;
    changed: number;
    needsReview: number;
    unchanged: number;
  };
  reviewGroups: ProductNameCleanupReviewGroup[];
};

function arraysEqual(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  const leftNull = left === null || left === undefined;
  const rightNull = right === null || right === undefined;

  if (leftNull !== rightNull) {
    return false;
  }

  return JSON.stringify(a) === JSON.stringify(b);
}

async function requireSupplier(
  executor: Executor,
  supplierId: string,
): Promise<{ id: string; name: string }> {
  const [supplier] = await executor
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId))
    .limit(1);

  if (!supplier) {
    throw new HttpError(404, "Supplier not found.");
  }

  return supplier;
}

export async function previewProductNameCleanup(
  executor: Executor,
  input: { supplierId: string },
): Promise<ProductNameCleanupPreview> {
  const supplier = await requireSupplier(executor, input.supplierId);
  const productRows = await executor
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      description: products.description,
      seoTitle: products.seoTitle,
      seoDescription: products.seoDescription,
      keyFeatures: products.keyFeatures,
      categoryName: categories.name,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(eq(products.supplierId, supplier.id))
    .orderBy(asc(products.name), asc(products.id));
  const rows: ProductNameCleanupRow[] = productRows.map((product) => {
    const result = cleanProductText({
      name: product.name,
      description: product.description,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      keyFeatures: product.keyFeatures,
      sku: product.sku,
      category: product.categoryName,
      supplierName: supplier.name,
    });
    const newName = result.name.value;
    const newDescription = result.description
      ? result.description.value || null
      : null;
    const newSeoTitle = result.seoTitle
      ? result.seoTitle.value || null
      : null;
    const newSeoDescription = result.seoDescription
      ? result.seoDescription.value || null
      : null;
    const newKeyFeatures = result.keyFeatures
      ? result.keyFeatures.map((feature) => feature.value)
      : null;
    const reviewIssues = [...result.reviewReasons];

    if (newName.length > 200) {
      reviewIssues.push("Name: cleaned name is over 200 characters.");
    }

    if (newDescription && newDescription.length > 5000) {
      reviewIssues.push(
        "Description: cleaned description is over 5,000 characters.",
      );
    }

    if (newSeoTitle && newSeoTitle.length > 200) {
      reviewIssues.push("SEO title: cleaned title is over 200 characters.");
    }

    if (newSeoDescription && newSeoDescription.length > 500) {
      reviewIssues.push(
        "SEO description: cleaned description is over 500 characters.",
      );
    }

    const changed =
      newName !== product.name ||
      newDescription !== product.description ||
      newSeoTitle !== product.seoTitle ||
      newSeoDescription !== product.seoDescription ||
      !arraysEqual(newKeyFeatures, product.keyFeatures);
    const status: ProductNameCleanupStatus =
      reviewIssues.length > 0
        ? "needs_review"
        : changed
          ? "change"
          : "unchanged";

    return {
      productId: product.id,
      sku: product.sku,
      oldName: product.name,
      newName,
      oldDescription: product.description,
      newDescription,
      oldSeoTitle: product.seoTitle,
      newSeoTitle,
      oldSeoDescription: product.seoDescription,
      newSeoDescription,
      oldKeyFeatures: product.keyFeatures,
      newKeyFeatures,
      status,
      reviewIssues,
    };
  });

  const reviewGroupMap = new Map<
    string,
    { count: number; examples: string[] }
  >();

  for (const row of rows) {
    for (const reason of new Set(row.reviewIssues)) {
      const group = reviewGroupMap.get(reason) ?? {
        count: 0,
        examples: [],
      };

      group.count += 1;

      if (group.examples.length < 3) {
        group.examples.push(row.oldName);
      }

      reviewGroupMap.set(reason, group);
    }
  }

  const reviewGroups: ProductNameCleanupReviewGroup[] = [
    ...reviewGroupMap.entries(),
  ]
    .map(([reason, group]) => ({
      reason,
      count: group.count,
      examples: group.examples,
    }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        left.reason.localeCompare(right.reason),
    );

  return {
    supplierId: supplier.id,
    supplierName: supplier.name,
    rows,
    counts: {
      total: rows.length,
      changed: rows.filter((row) => row.status === "change").length,
      needsReview: rows.filter((row) => row.status === "needs_review")
        .length,
      unchanged: rows.filter((row) => row.status === "unchanged")
        .length,
    },
    reviewGroups,
  };
}

export type ProductNameCleanupInputRow = {
  productId: string;
  name?: string;
  description?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  keyFeatures?: string[] | null;
};

export type ProductNameCleanupApplied = {
  batch: typeof productNameCleanupBatches.$inferSelect;
  supplierId: string | null;
  supplierName: string | null;
  updatedCount: number;
  unchangedCount: number;
};

function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed ? trimmed : null;
}

export async function applyProductNameCleanup(
  database: Database,
  input: {
    adminId: string;
    supplierId: string;
    rows: ProductNameCleanupInputRow[];
    now?: Date;
  },
): Promise<ProductNameCleanupApplied> {
  const now = input.now ?? new Date();
  const deduped = new Map<string, ProductNameCleanupInputRow>();

  for (const row of input.rows) {
    deduped.set(row.productId, row);
  }

  const rowList = [...deduped.values()];

  if (rowList.length === 0) {
    throw new HttpError(400, "Choose at least one product to clean.");
  }

  return database.transaction(async (tx) => {
    const supplier = await requireSupplier(tx, input.supplierId);
    const productIds = rowList.map((row) => row.productId);
    const existingRows = await tx
      .select()
      .from(products)
      .where(
        and(
          eq(products.supplierId, supplier.id),
          inArray(products.id, productIds),
        ),
      )
      .orderBy(asc(products.id))
      .for("update");

    if (existingRows.length !== productIds.length) {
      throw new HttpError(
        400,
        "One or more selected products are not in this supplier.",
      );
    }

    const existingById = new Map(
      existingRows.map((product) => [product.id, product]),
    );
    const items: Array<typeof productNameCleanupItems.$inferInsert> = [];
    const updates: Array<{
      productId: string;
      set: Partial<typeof products.$inferInsert>;
    }> = [];
    let unchangedCount = 0;

    for (const row of rowList) {
      const existing = existingById.get(row.productId)!;
      const nextName =
        row.name !== undefined ? row.name.trim() : existing.name;

      if (!nextName) {
        throw new HttpError(400, "Product name is required.", {
          name: "Product name is required.",
        });
      }

      const nextDescription =
        row.description !== undefined
          ? normalizeNullableText(row.description)
          : existing.description;
      const nextSeoTitle =
        row.seoTitle !== undefined
          ? normalizeNullableText(row.seoTitle)
          : existing.seoTitle;
      const nextSeoDescription =
        row.seoDescription !== undefined
          ? normalizeNullableText(row.seoDescription)
          : existing.seoDescription;
      const nextKeyFeatures =
        row.keyFeatures !== undefined
          ? row.keyFeatures === null
            ? null
            : row.keyFeatures.map((feature) => feature.trim())
          : existing.keyFeatures;
      const changed =
        nextName !== existing.name ||
        nextDescription !== existing.description ||
        nextSeoTitle !== existing.seoTitle ||
        nextSeoDescription !== existing.seoDescription ||
        !arraysEqual(nextKeyFeatures, existing.keyFeatures);

      if (!changed) {
        unchangedCount += 1;
        continue;
      }

      const set: Partial<typeof products.$inferInsert> = {
        updatedAt: now,
      };

      if (nextName !== existing.name) {
        set.name = nextName;
      }

      if (nextDescription !== existing.description) {
        set.description = nextDescription;
      }

      if (nextSeoTitle !== existing.seoTitle) {
        set.seoTitle = nextSeoTitle;
      }

      if (nextSeoDescription !== existing.seoDescription) {
        set.seoDescription = nextSeoDescription;
      }

      if (!arraysEqual(nextKeyFeatures, existing.keyFeatures)) {
        set.keyFeatures = nextKeyFeatures;
      }

      updates.push({ productId: existing.id, set });
      items.push({
        batchId: "",
        productId: existing.id,
        oldName: existing.name,
        newName: nextName,
        oldDescription: existing.description,
        newDescription: nextDescription,
        oldSeoTitle: existing.seoTitle,
        newSeoTitle: nextSeoTitle,
        oldSeoDescription: existing.seoDescription,
        newSeoDescription: nextSeoDescription,
        oldKeyFeatures: existing.keyFeatures,
        newKeyFeatures: nextKeyFeatures,
      });
    }

    if (updates.length === 0) {
      throw new HttpError(400, "No product names would change.");
    }

    for (const update of updates) {
      await tx
        .update(products)
        .set(update.set)
        .where(eq(products.id, update.productId));
    }

    const [batch] = await tx
      .insert(productNameCleanupBatches)
      .values({
        adminUserId: input.adminId,
        supplierId: supplier.id,
        itemCount: updates.length,
      })
      .returning();

    await tx.insert(productNameCleanupItems).values(
      items.map((item) => ({
        ...item,
        batchId: batch.id,
      })),
    );

    await writeAudit(tx, {
      adminUserId: input.adminId,
      action: "product.name_cleanup.apply",
      entity: "product_name_cleanup_batch",
      entityId: batch.id,
      details: {
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        item_count: updates.length,
        product_ids: updates.map((update) => update.productId),
      },
    });

    return {
      batch,
      supplierId: supplier.id,
      supplierName: supplier.name,
      updatedCount: updates.length,
      unchangedCount,
    };
  });
}

export type ProductNameCleanupUndoResult = {
  restored_count: number;
  skipped_count: number;
  skipped: Array<{
    product_id: string;
    product_name: string | null;
    reason: string;
  }>;
};

export async function undoProductNameCleanupBatch(
  database: Database,
  options: { adminId: string; batchId: string; now?: Date },
): Promise<ProductNameCleanupUndoResult> {
  const now = options.now ?? new Date();

  return database.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(productNameCleanupBatches)
      .where(eq(productNameCleanupBatches.id, options.batchId))
      .limit(1);

    if (!batch) {
      throw new HttpError(404, "Name cleanup not found.");
    }

    if (batch.undoneAt) {
      throw new HttpError(
        409,
        "This name cleanup has already been undone.",
      );
    }

    const items = await tx
      .select()
      .from(productNameCleanupItems)
      .where(eq(productNameCleanupItems.batchId, options.batchId));
    const productIds = [
      ...new Set(items.map((item) => item.productId)),
    ];
    const productRows =
      productIds.length > 0
        ? await tx
            .select()
            .from(products)
            .where(inArray(products.id, productIds))
            .orderBy(asc(products.id))
            .for("update")
        : [];
    const productsById = new Map(
      productRows.map((product) => [product.id, product]),
    );
    const skipped: ProductNameCleanupUndoResult["skipped"] = [];
    const restores: Array<{
      productId: string;
      item: typeof productNameCleanupItems.$inferSelect;
    }> = [];

    for (const item of items) {
      const product = productsById.get(item.productId);

      if (!product) {
        skipped.push({
          product_id: item.productId,
          product_name: null,
          reason: "The product no longer exists.",
        });
        continue;
      }

      if (
        product.name !== item.newName ||
        product.description !== item.newDescription ||
        product.seoTitle !== item.newSeoTitle ||
        product.seoDescription !== item.newSeoDescription ||
        !arraysEqual(product.keyFeatures, item.newKeyFeatures)
      ) {
        skipped.push({
          product_id: item.productId,
          product_name: product.name,
          reason: "Changed since the name cleanup.",
        });
        continue;
      }

      restores.push({ productId: item.productId, item });
    }

    for (const restore of restores) {
      await tx
        .update(products)
        .set({
          name: restore.item.oldName,
          description: restore.item.oldDescription,
          seoTitle: restore.item.oldSeoTitle,
          seoDescription: restore.item.oldSeoDescription,
          keyFeatures: restore.item.oldKeyFeatures,
          updatedAt: now,
        })
        .where(eq(products.id, restore.productId));
    }

    const [undone] = await tx
      .update(productNameCleanupBatches)
      .set({
        undoneAt: now,
        undoneByAdminUserId: options.adminId,
      })
      .where(
        and(
          eq(productNameCleanupBatches.id, options.batchId),
          isNull(productNameCleanupBatches.undoneAt),
        ),
      )
      .returning();

    if (!undone) {
      throw new HttpError(
        409,
        "This name cleanup has already been undone.",
      );
    }

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.name_cleanup.undo",
      entity: "product_name_cleanup_batch",
      entityId: options.batchId,
      details: {
        restored_count: restores.length,
        skipped_count: skipped.length,
        supplier_id: batch.supplierId,
      },
    });

    return {
      restored_count: restores.length,
      skipped_count: skipped.length,
      skipped,
    };
  });
}

type BatchListRow = {
  batch: typeof productNameCleanupBatches.$inferSelect;
  supplierName: string | null;
  adminEmail: string | null;
  adminName: string | null;
  undoneEmail: string | null;
  undoneName: string | null;
};

function serializeBatch(row: BatchListRow) {
  return {
    id: row.batch.id,
    supplier_id: row.batch.supplierId,
    supplier_name: row.supplierName,
    item_count: row.batch.itemCount,
    created_at: row.batch.createdAt,
    undone_at: row.batch.undoneAt,
    admin: {
      id: row.batch.adminUserId,
      email: row.adminEmail,
      name: row.adminName,
    },
    undone_by: row.batch.undoneByAdminUserId
      ? {
          id: row.batch.undoneByAdminUserId,
          email: row.undoneEmail,
          name: row.undoneName,
        }
      : null,
  };
}

export async function listProductNameCleanupBatches(
  executor: Executor,
) {
  const undoneBy = alias(adminUsers, "name_cleanup_undone_by");
  const rows = await executor
    .select({
      batch: productNameCleanupBatches,
      supplierName: suppliers.name,
      adminEmail: adminUsers.email,
      adminName: adminUsers.name,
      undoneEmail: undoneBy.email,
      undoneName: undoneBy.name,
    })
    .from(productNameCleanupBatches)
    .leftJoin(
      suppliers,
      eq(productNameCleanupBatches.supplierId, suppliers.id),
    )
    .leftJoin(
      adminUsers,
      eq(productNameCleanupBatches.adminUserId, adminUsers.id),
    )
    .leftJoin(
      undoneBy,
      eq(productNameCleanupBatches.undoneByAdminUserId, undoneBy.id),
    )
    .orderBy(desc(productNameCleanupBatches.createdAt))
    .limit(20);

  return rows.map(serializeBatch);
}
