import { and, eq, ilike, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { productImages, products } from "../db/schema";
import type { Product } from "../db/schema";

const optionalBoolean = z.preprocess((value) => {
  if (value === "true" || value === true) {
    return true;
  }

  if (value === "false" || value === false) {
    return false;
  }

  return undefined;
}, z.boolean().optional());

const filterFields = {
  search: z.string().trim().max(200).optional(),
  category_id: z
    .string()
    .uuid("Choose a valid category.")
    .nullable()
    .optional(),
  supplier_id: z
    .string()
    .uuid("Choose a valid supplier.")
    .nullable()
    .optional(),
  status: z.enum(["draft", "active", "archived"]).nullable().optional(),
  low_stock: optionalBoolean,
  price_needed: optionalBoolean,
  no_photo: optionalBoolean,
  photo_failed: optionalBoolean,
};

export const productFilterQuerySchema = z.object(filterFields);
export const productFilterBodySchema = z.object(filterFields).strict();

export type ParsedProductFilter = z.infer<typeof productFilterQuerySchema>;

export type ProductFilter = {
  search: string;
  categoryId: string | null;
  supplierId: string | null;
  status: Product["status"] | null;
  lowStock: boolean;
  priceNeeded: boolean;
  noPhoto: boolean;
  photoFailed: boolean;
};

export function normalizeProductFilter(
  input: ParsedProductFilter,
): ProductFilter {
  return {
    search: (input.search ?? "").trim(),
    categoryId: input.category_id ?? null,
    supplierId: input.supplier_id ?? null,
    status: input.status ?? null,
    lowStock: Boolean(input.low_stock),
    priceNeeded: Boolean(input.price_needed),
    noPhoto: Boolean(input.no_photo),
    photoFailed: Boolean(input.photo_failed),
  };
}

export function emptyProductFilter(): ProductFilter {
  return {
    search: "",
    categoryId: null,
    supplierId: null,
    status: null,
    lowStock: false,
    priceNeeded: false,
    noPhoto: false,
    photoFailed: false,
  };
}

export function buildProductFilterConditions(filter: ProductFilter): SQL[] {
  const conditions: SQL[] = [];

  if (filter.search) {
    const term = `%${filter.search}%`;
    const searchCondition = or(
      ilike(products.name, term),
      ilike(products.sku, term),
    );

    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }

  if (filter.categoryId) {
    conditions.push(eq(products.categoryId, filter.categoryId));
  }

  if (filter.supplierId) {
    conditions.push(eq(products.supplierId, filter.supplierId));
  }

  if (filter.status) {
    conditions.push(eq(products.status, filter.status));
  }

  if (filter.lowStock) {
    conditions.push(
      and(
        eq(products.madeToOrder, false),
        sql`${products.stockQty} <= ${products.lowStockThreshold}`,
      )!,
    );
  }

  if (filter.priceNeeded) {
    conditions.push(
      and(eq(products.status, "draft"), eq(products.priceCents, 0))!,
    );
  }

  if (filter.noPhoto) {
    conditions.push(
      sql`not exists (
        select 1 from ${productImages}
        where ${productImages.productId} = ${products.id}
      )`,
    );
  }

  if (filter.photoFailed) {
    conditions.push(isNotNull(products.imageDownloadFailureCode));
  }

  return conditions;
}

export function serializeProductFilter(
  filter: ProductFilter,
): Record<string, unknown> {
  return {
    ...(filter.search ? { search: filter.search } : {}),
    ...(filter.categoryId ? { category_id: filter.categoryId } : {}),
    ...(filter.supplierId ? { supplier_id: filter.supplierId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.lowStock ? { low_stock: true } : {}),
    ...(filter.priceNeeded ? { price_needed: true } : {}),
    ...(filter.noPhoto ? { no_photo: true } : {}),
    ...(filter.photoFailed ? { photo_failed: true } : {}),
  };
}
