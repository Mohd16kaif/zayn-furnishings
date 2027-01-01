import {
  and,
  count,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { categories, products } from "../db/schema";
import {
  HttpError,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";

export const BULK_CATEGORY_MAX_SELECTED = 5000;

export type BulkCategoryTarget =
  | { type: "selected"; productIds: string[] }
  | { type: "filter"; search: string; supplierId: string | null };

export type BulkCategoryPreview = {
  categoryId: string;
  categoryName: string;
  matchedCount: number;
  updatedCount: number;
  unchangedCount: number;
};

async function requireCategory(
  executor: Executor,
  categoryId: string,
): Promise<{ id: string; name: string }> {
  const [category] = await executor
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1);

  if (!category) {
    throw new HttpError(400, "The selected category was not found.", {
      category_id: "The selected category was not found.",
    });
  }

  return category;
}

function buildTargetWhere(target: BulkCategoryTarget): SQL {
  if (target.type === "selected") {
    const ids = [...new Set(target.productIds)];

    if (ids.length === 0) {
      throw new HttpError(400, "Select at least one product.", {
        product_ids: "Select at least one product.",
      });
    }

    if (ids.length > BULK_CATEGORY_MAX_SELECTED) {
      throw new HttpError(
        400,
        `Select at most ${BULK_CATEGORY_MAX_SELECTED} products at a time.`,
      );
    }

    return inArray(products.id, ids)!;
  }

  const search = target.search.trim();
  const conditions: SQL[] = [];

  if (search) {
    const term = `%${search}%`;
    const searchCondition = or(
      ilike(products.name, term),
      ilike(products.sku, term),
    );

    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }

  if (target.supplierId) {
    conditions.push(eq(products.supplierId, target.supplierId));
  }

  if (conditions.length === 0) {
    throw new HttpError(
      400,
      "Choose a search or supplier filter, or select products in the table.",
      { search: "Choose a search or supplier filter." },
    );
  }

  return conditions.length === 1 ? conditions[0] : and(...conditions)!;
}

async function loadCategoryCounts(
  executor: Executor,
  target: BulkCategoryTarget,
  categoryId: string,
): Promise<{
  category: { id: string; name: string };
  matchedCount: number;
  updatedCount: number;
  unchangedCount: number;
}> {
  const category = await requireCategory(executor, categoryId);
  const where = buildTargetWhere(target);
  const [row] = await executor
    .select({
      matched: count(),
      unchanged: sql<number>`count(*) filter (where ${products.categoryId} = ${categoryId})`,
    })
    .from(products)
    .where(where);
  const matchedCount = Number(row?.matched ?? 0);
  const unchangedCount = Number(row?.unchanged ?? 0);

  return {
    category,
    matchedCount,
    updatedCount: Math.max(0, matchedCount - unchangedCount),
    unchangedCount,
  };
}

export async function previewBulkCategory(
  executor: Executor,
  input: { categoryId: string; target: BulkCategoryTarget },
): Promise<BulkCategoryPreview> {
  const result = await loadCategoryCounts(
    executor,
    input.target,
    input.categoryId,
  );

  return {
    categoryId: result.category.id,
    categoryName: result.category.name,
    matchedCount: result.matchedCount,
    updatedCount: result.updatedCount,
    unchangedCount: result.unchangedCount,
  };
}

export async function applyBulkCategory(
  database: Database,
  input: {
    adminId: string;
    categoryId: string;
    target: BulkCategoryTarget;
    now?: Date;
  },
): Promise<BulkCategoryPreview> {
  return database.transaction(async (tx) => {
    const category = await requireCategory(tx, input.categoryId);
    const where = buildTargetWhere(input.target);
    const [before] = await tx
      .select({ matched: count() })
      .from(products)
      .where(where);
    const matchedCount = Number(before?.matched ?? 0);
    const now = input.now ?? new Date();
    const updated = await tx
      .update(products)
      .set({ categoryId: input.categoryId, updatedAt: now })
      .where(
        and(
          where,
          sql`${products.categoryId} is distinct from ${input.categoryId}`,
        )!,
      )
      .returning({ id: products.id });
    const updatedCount = updated.length;

    await writeAudit(tx, {
      adminUserId: input.adminId,
      action: "product.category.bulk",
      entity: "product",
      entityId: null,
      details: {
        category_id: category.id,
        category_name: category.name,
        scope: input.target.type,
        ...(input.target.type === "filter"
          ? {
              search: input.target.search.trim() || null,
              supplier_id: input.target.supplierId,
            }
          : {}),
        matched_count: matchedCount,
        updated_count: updatedCount,
        unchanged_count: Math.max(0, matchedCount - updatedCount),
        product_ids: updated.slice(0, 200).map((row) => row.id),
      },
    });

    return {
      categoryId: category.id,
      categoryName: category.name,
      matchedCount,
      updatedCount,
      unchangedCount: Math.max(0, matchedCount - updatedCount),
    };
  });
}
