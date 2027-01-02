import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  categories,
  products,
  supplierCategoryFetchItems,
  supplierCategoryFetchJobs,
  supplierCategoryMappings,
} from "../db/schema";
import {
  HttpError,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";

export type SupplierCategoryMapping = Record<string, string | null>;

export type SupplierCategoryProductMapping = Record<
  string,
  string | null
>;

export type SupplierCategoryPreviewUpdate = {
  supplierCategory: string;
  categoryId: string;
  categoryName: string;
  count: number;
};

export type SupplierCategoryApplyPreview = {
  jobId: string;
  updates: SupplierCategoryPreviewUpdate[];
  totalProducts: number;
  skippedIneligible: number;
  manualCount: number;
  unmappedProducts: number;
};

type DetailedUpdate = SupplierCategoryPreviewUpdate & {
  productIds: string[];
};

type ApplyPlan = {
  preview: SupplierCategoryApplyPreview;
  detailedUpdates: DetailedUpdate[];
  mapping: SupplierCategoryMapping;
  supplierIdsByCategory: Map<string, string[]>;
};

async function loadApplyPlan(
  executor: Executor,
  input: {
    jobId: string;
    mapping: SupplierCategoryMapping;
    productMapping?: SupplierCategoryProductMapping;
  },
): Promise<ApplyPlan> {
  const [job] = await executor
    .select({
      id: supplierCategoryFetchJobs.id,
      status: supplierCategoryFetchJobs.status,
    })
    .from(supplierCategoryFetchJobs)
    .where(eq(supplierCategoryFetchJobs.id, input.jobId))
    .limit(1);

  if (!job) {
    throw new HttpError(404, "Category fetch job not found.");
  }

  if (job.status !== "completed") {
    throw new HttpError(
      409,
      "Wait for the category collection to finish before continuing.",
    );
  }

  const mapping: SupplierCategoryMapping = {};
  const productMapping: SupplierCategoryProductMapping = {};
  const categoryIds = new Set<string>();

  for (const [supplierCategory, rawCategoryId] of Object.entries(
    input.mapping ?? {},
  )) {
    const key = supplierCategory.trim();

    if (!key) {
      continue;
    }

    const categoryId =
      typeof rawCategoryId === "string" && rawCategoryId.trim()
        ? rawCategoryId.trim()
        : null;

    mapping[key] = categoryId;

    if (categoryId) {
      categoryIds.add(categoryId);
    }
  }

  for (const [productId, rawCategoryId] of Object.entries(
    input.productMapping ?? {},
  )) {
    const key = productId.trim();

    if (!key) {
      continue;
    }

    const categoryId =
      typeof rawCategoryId === "string" && rawCategoryId.trim()
        ? rawCategoryId.trim()
        : null;

    productMapping[key] = categoryId;

    if (categoryId) {
      categoryIds.add(categoryId);
    }
  }

  const categoryRows =
    categoryIds.size > 0
      ? await executor
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(inArray(categories.id, [...categoryIds]))
      : [];
  const categoryById = new Map(
    categoryRows.map((category) => [category.id, category.name]),
  );

  if (categoryById.size !== categoryIds.size) {
    throw new HttpError(
      400,
      "One or more selected store categories were not found.",
    );
  }

  const itemRows = await executor
    .select({
      itemId: supplierCategoryFetchItems.id,
      productId: supplierCategoryFetchItems.productId,
      supplierCategory: supplierCategoryFetchItems.supplierCategory,
      productStatus: products.status,
      productCategoryId: products.categoryId,
      productSupplierId: products.supplierId,
    })
    .from(supplierCategoryFetchItems)
    .leftJoin(products, eq(products.id, supplierCategoryFetchItems.productId))
    .where(
      and(
        eq(supplierCategoryFetchItems.jobId, input.jobId),
        eq(supplierCategoryFetchItems.status, "done"),
        isNotNull(supplierCategoryFetchItems.supplierCategory),
      ),
    )
    .orderBy(asc(supplierCategoryFetchItems.position));
  const manualRows = await executor
    .select({
      itemId: supplierCategoryFetchItems.id,
      productId: supplierCategoryFetchItems.productId,
      sku: supplierCategoryFetchItems.sku,
      reason: supplierCategoryFetchItems.reason,
      productStatus: products.status,
      productCategoryId: products.categoryId,
    })
    .from(supplierCategoryFetchItems)
    .leftJoin(products, eq(products.id, supplierCategoryFetchItems.productId))
    .where(
      and(
        eq(supplierCategoryFetchItems.jobId, input.jobId),
        eq(supplierCategoryFetchItems.status, "manual"),
      ),
    )
    .orderBy(asc(supplierCategoryFetchItems.position));
  const eligibleByGroup = new Map<
    string,
    { supplierCategory: string; categoryId: string; productIds: Set<string> }
  >();
  const supplierIdsByCategory = new Map<string, Set<string>>();
  let skippedIneligible = 0;
  let unmappedProducts = 0;
  let manualCount = 0;

  const addEligible = (
    supplierCategory: string,
    categoryId: string,
    productId: string,
  ) => {
    const key = `${supplierCategory}\u0000${categoryId}`;
    const group = eligibleByGroup.get(key) ?? {
      supplierCategory,
      categoryId,
      productIds: new Set<string>(),
    };

    group.productIds.add(productId);
    eligibleByGroup.set(key, group);
  };

  for (const row of itemRows) {
    const supplierCategory = row.supplierCategory?.trim() ?? "";

    if (!supplierCategory) {
      skippedIneligible += 1;
      continue;
    }

    if (row.productSupplierId) {
      const supplierIds =
        supplierIdsByCategory.get(supplierCategory) ?? new Set<string>();

      supplierIds.add(row.productSupplierId);
      supplierIdsByCategory.set(supplierCategory, supplierIds);
    }

    if (
      !row.productId ||
      row.productStatus !== "draft" ||
      row.productCategoryId !== null
    ) {
      skippedIneligible += 1;
      continue;
    }

    const hasProductOverride = Object.prototype.hasOwnProperty.call(
      productMapping,
      row.productId,
    );
    const mappedCategoryId = hasProductOverride
      ? productMapping[row.productId] ?? null
      : mapping[supplierCategory] ?? null;

    if (!mappedCategoryId) {
      unmappedProducts += 1;
      continue;
    }

    addEligible(supplierCategory, mappedCategoryId, row.productId);
  }

  for (const row of manualRows) {
    const productId = row.productId ?? null;
    const hasProductOverride =
      productId !== null &&
      Object.prototype.hasOwnProperty.call(productMapping, productId);
    const mappedCategoryId =
      productId !== null && hasProductOverride
        ? productMapping[productId] ?? null
        : null;

    if (!mappedCategoryId) {
      manualCount += 1;
      continue;
    }

    if (
      !productId ||
      row.productStatus !== "draft" ||
      row.productCategoryId !== null
    ) {
      skippedIneligible += 1;
      continue;
    }

    addEligible("Home > SKU", mappedCategoryId, productId);
  }

  const detailedUpdates: DetailedUpdate[] = [...eligibleByGroup.values()]
    .map((group) => {
      const productIds = [...group.productIds];

      return {
        supplierCategory: group.supplierCategory,
        categoryId: group.categoryId,
        categoryName: categoryById.get(group.categoryId)!,
        productIds,
        count: productIds.length,
      };
    })
    .sort(
      (left, right) =>
        left.supplierCategory.localeCompare(right.supplierCategory) ||
        left.categoryName.localeCompare(right.categoryName),
    );
  const updates = detailedUpdates.map(
    ({ supplierCategory, categoryId, categoryName, count: itemCount }) => ({
      supplierCategory,
      categoryId,
      categoryName,
      count: itemCount,
    }),
  );
  const totalProducts = updates.reduce(
    (total, update) => total + update.count,
    0,
  );

  return {
    preview: {
      jobId: input.jobId,
      updates,
      totalProducts,
      skippedIneligible,
      manualCount,
      unmappedProducts,
    },
    detailedUpdates,
    mapping,
    supplierIdsByCategory: new Map(
      [...supplierIdsByCategory.entries()].map(([category, ids]) => [
        category,
        [...ids],
      ]),
    ),
  };
}

export async function previewSupplierCategoryApply(
  executor: Executor,
  input: {
    jobId: string;
    mapping: SupplierCategoryMapping;
    productMapping?: SupplierCategoryProductMapping;
  },
): Promise<SupplierCategoryApplyPreview> {
  return (await loadApplyPlan(executor, input)).preview;
}

export type SupplierCategoryApplyResult = {
  jobId: string;
  updatedCount: number;
  skippedIneligible: number;
  manualCount: number;
  unmappedProducts: number;
  updates: Array<{
    supplierCategory: string;
    categoryId: string;
    categoryName: string;
    updatedCount: number;
  }>;
};

export async function applySupplierCategoryApply(
  database: Database,
  input: {
    adminId: string;
    jobId: string;
    mapping: SupplierCategoryMapping;
    productMapping?: SupplierCategoryProductMapping;
    now?: Date;
  },
): Promise<SupplierCategoryApplyResult> {
  const now = input.now ?? new Date();
  const result = await database.transaction(async (tx) => {
    const plan = await loadApplyPlan(tx, {
      jobId: input.jobId,
      mapping: input.mapping,
      productMapping: input.productMapping,
    });
    const updates: SupplierCategoryApplyResult["updates"] = [];
    const updatedIds: string[] = [];

    for (const update of plan.detailedUpdates) {
      const rows = await tx
        .update(products)
        .set({ categoryId: update.categoryId, updatedAt: now })
        .where(
          and(
            inArray(products.id, update.productIds),
            eq(products.status, "draft"),
            isNull(products.categoryId),
          ),
        )
        .returning({ id: products.id });

      if (rows.length === 0) {
        continue;
      }

      updatedIds.push(...rows.map((row) => row.id));
      updates.push({
        supplierCategory: update.supplierCategory,
        categoryId: update.categoryId,
        categoryName: update.categoryName,
        updatedCount: rows.length,
      });
    }

    for (const [supplierCategory, categoryId] of Object.entries(
      plan.mapping,
    )) {
      const supplierIds =
        plan.supplierIdsByCategory.get(supplierCategory) ?? [];

      if (supplierIds.length === 0) {
        continue;
      }

      if (!categoryId) {
        await tx
          .delete(supplierCategoryMappings)
          .where(
            and(
              inArray(supplierCategoryMappings.supplierId, supplierIds),
              eq(
                supplierCategoryMappings.supplierCategory,
                supplierCategory,
              ),
            ),
          );
        continue;
      }

      for (const supplierId of supplierIds) {
        await tx
          .insert(supplierCategoryMappings)
          .values({
            supplierId,
            supplierCategory,
            categoryId,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              supplierCategoryMappings.supplierId,
              supplierCategoryMappings.supplierCategory,
            ],
            set: {
              categoryId,
              updatedAt: now,
            },
          });
      }
    }

    const updatedCount = updatedIds.length;
    const skippedIneligible =
      plan.preview.skippedIneligible +
      Math.max(0, plan.preview.totalProducts - updatedCount);

    await writeAudit(tx, {
      adminUserId: input.adminId,
      action: "product.category.supplier_fill",
      entity: "product_batch",
      entityId: input.jobId,
      details: {
        job_id: input.jobId,
        mapping: input.mapping,
        updated_count: updatedCount,
        skipped_ineligible_items: skippedIneligible,
        manual_count: plan.preview.manualCount,
        unmapped_products: plan.preview.unmappedProducts,
        updates: updates.map((update) => ({
          supplier_category: update.supplierCategory,
          category_id: update.categoryId,
          category_name: update.categoryName,
          updated_count: update.updatedCount,
        })),
        product_ids: updatedIds,
      },
    });

    return {
      jobId: input.jobId,
      updatedCount,
      skippedIneligible,
      manualCount: plan.preview.manualCount,
      unmappedProducts: plan.preview.unmappedProducts,
      updates,
    };
  });

  return result;
}
