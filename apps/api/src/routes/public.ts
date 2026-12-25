import { createHash } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  min,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { Router, type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { PublicDeliveryCheck } from "@zayn/shared";
import {
  deliveryRestrictionForZip,
  evaluateDiscountCode,
  formatProductDescription,
  formatProductDisplayName,
  isAnnouncementBarActive,
  maxOrderQty,
  maxPurchasableQty,
} from "@zayn/shared";
import { z } from "zod";
import { db } from "../db/client";
import {
  categories,
  contentBlocks,
  deliveryZones,
  discountCodes,
  productImages,
  products,
  type Product,
} from "../db/schema";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  computeDeliveryQuote,
  type DeliveryZoneRow,
} from "../lib/deliveryPricing";
import { resolveMediaUrl } from "../lib/mediaUrls";
import {
  buildProductAttributeFacets,
  normalizeProductAttributeItem,
  parseProductAttributeQuery,
  type ProductAttributeKind,
} from "../lib/productAttributes";
import { shortProductDescription } from "../lib/productDescription";
import {
  primaryImagesByProduct,
  type PrimaryProductImage,
} from "../lib/productImages";
import {
  rateLimitVisitorKey,
  storefrontKeyMatches,
  trustedVisitorIp,
} from "../lib/storefrontAccess";
import { readStoreSettings } from "../lib/storeSettings";

const PUBLIC_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";
const PUBLIC_RATE_LIMIT = 120;
const STOREFRONT_RATE_LIMIT = 300;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const RELATED_PRODUCTS_LIMIT = 18;
const RELATED_PRODUCTS_BUCKET_MS = 6 * 60 * 60 * 1000;
const RELATED_PRODUCTS_NEWEST_POOL = 60;

const productDetailQuerySchema = z.object({
  related_bucket: z.coerce
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .optional(),
});

const publicRateLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  limit: (req: Request) =>
    storefrontKeyMatches(req)
      ? STOREFRONT_RATE_LIMIT
      : PUBLIC_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const visitorIp = trustedVisitorIp(req);

    if (visitorIp) {
      return `storefront:${ipKeyGenerator(visitorIp)}`;
    }

    return ipKeyGenerator(req.ip ?? "");
  },
  message: { error: "Too many requests. Please try again in a minute." },
});

function cacheGet(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.set("Cache-Control", PUBLIC_CACHE_CONTROL);
  next();
}

function requireDatabase(res: Response): boolean {
  if (!db) {
    res.status(500).json({ error: "Database is not configured" });
    return false;
  }

  return true;
}

function optionalBooleanQuery() {
  return z.preprocess((value) => {
    if (value === "true" || value === true) {
      return true;
    }
    if (value === "false" || value === false) {
      return false;
    }
    return undefined;
  }, z.boolean().optional());
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function productAttributeFilter(
  column: SQLWrapper,
  selectedValue: string,
  kind: ProductAttributeKind,
): SQL {
  const items = parseProductAttributeQuery(selectedValue, kind);

  if (items.length === 0) {
    return sql`false`;
  }

  const splitPattern = kind === "color" ? "[,/]" : ",";
  const matches = items.map(
    (item) => sql`exists (
      select 1
      from unnest(regexp_split_to_array(lower(coalesce(${column}, '')), ${splitPattern})) as attribute_item
      where regexp_replace(trim(attribute_item), '[[:space:]]+', ' ', 'g') = ${normalizeProductAttributeItem(item)}
    )`,
  );

  return or(...matches) ?? sql`false`;
}

function numericValue(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function dollarsToCents(value: number): number {
  return Math.round(value * 100);
}

function centsToDollars(
  value: number | string | null | undefined,
): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  return Number((Number(value) / 100).toFixed(2));
}

type PublicProductRow = {
  product: Product;
  categoryName: string | null;
  categorySlug: string | null;
};

function serializePublicProductCard(
  row: PublicProductRow,
  primaryImage: PrimaryProductImage | null,
) {
  return {
    id: row.product.id,
    name: row.product.name,
    slug: row.product.slug,
    price_cents: row.product.priceCents,
    sale_price_cents: row.product.salePriceCents,
    in_stock: row.product.madeToOrder || row.product.stockQty > 0,
    primary_image_url: primaryImage?.url ?? null,
    secondary_image_url: primaryImage?.secondaryUrl ?? null,
    primary_image_focal_x: primaryImage?.focalX ?? 50,
    primary_image_focal_y: primaryImage?.focalY ?? 50,
    category_name: row.categoryName,
    category_slug: row.categorySlug,
    material: row.product.material,
    color: row.product.color,
    short_description: shortProductDescription(
      formatProductDescription(row.product.description ?? ""),
    ),
  };
}

function rotationRank(bucket: number, id: string): string {
  return createHash("sha256").update(`${bucket}:${id}`).digest("hex");
}

function hasProductPhotoCondition(): SQL {
  return sql`exists (select 1 from ${productImages} where ${productImages.productId} = ${products.id})`;
}

function relatedRotationOrder(bucket: number): SQL {
  return sql`md5(${products.id}::text || ':' || ${bucket})`;
}

async function loadRelatedProducts(
  current: {
    id: string;
    categoryId: string | null;
    categoryParentId: string | null;
  },
  bucket: number,
): Promise<ReturnType<typeof serializePublicProductCard>[]> {
  const selected: PublicProductRow[] = [];
  const seen = new Set<string>([current.id]);
  const hasPhoto = hasProductPhotoCondition();

  const addRows = (rows: PublicProductRow[]) => {
    for (const item of rows) {
      if (selected.length >= RELATED_PRODUCTS_LIMIT) {
        return;
      }

      if (seen.has(item.product.id)) {
        continue;
      }

      seen.add(item.product.id);
      selected.push(item);
    }
  };

  if (current.categoryId) {
    const sameCategoryRows = await db!
      .select({
        product: products,
        categoryName: categories.name,
        categorySlug: categories.slug,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          eq(products.status, "active"),
          eq(products.categoryId, current.categoryId),
          sql`${products.id} <> ${current.id}`,
          hasPhoto,
        ),
      )
      .orderBy(relatedRotationOrder(bucket))
      .limit(RELATED_PRODUCTS_LIMIT);

    addRows(sameCategoryRows);

    const siblingRows = await db!
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          current.categoryParentId
            ? eq(categories.parentId, current.categoryParentId)
            : isNull(categories.parentId),
          eq(categories.isActive, true),
          sql`${categories.id} <> ${current.categoryId}`,
        ),
      );
    const siblingIds = siblingRows.map((item) => item.id);

    if (siblingIds.length > 0) {
      const siblingProducts = await db!
        .select({
          product: products,
          categoryName: categories.name,
          categorySlug: categories.slug,
        })
        .from(products)
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(
          and(
            eq(products.status, "active"),
            inArray(products.categoryId, siblingIds),
            sql`${products.id} <> ${current.id}`,
            hasPhoto,
          ),
        )
        .orderBy(relatedRotationOrder(bucket))
        .limit(RELATED_PRODUCTS_LIMIT);

      addRows(siblingProducts);
    }
  }

  if (selected.length < RELATED_PRODUCTS_LIMIT) {
    const newestRows = await db!
      .select({
        product: products,
        categoryName: categories.name,
        categorySlug: categories.slug,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          eq(products.status, "active"),
          sql`${products.id} <> ${current.id}`,
          hasPhoto,
        ),
      )
      .orderBy(desc(products.createdAt))
      .limit(RELATED_PRODUCTS_NEWEST_POOL);

    const rankedNewest = newestRows
      .filter((item) => !seen.has(item.product.id))
      .sort((left, right) => {
        const leftRank = rotationRank(bucket, left.product.id);
        const rightRank = rotationRank(bucket, right.product.id);

        return leftRank < rightRank ? -1 : leftRank > rightRank ? 1 : 0;
      });

    addRows(rankedNewest);
  }

  const images = await primaryImagesByProduct(
    db!,
    selected.map((item) => item.product.id),
  );

  return selected.map((item) =>
    serializePublicProductCard(
      item,
      images.get(item.product.id) ?? null,
    ),
  );
}

const MAX_WISHLIST_IDS = 100;

const idsQueryField = z
  .string()
  .trim()
  .max(4000)
  .optional()
  .transform((value) =>
    value === undefined
      ? undefined
      : Array.from(
          new Set(
            value
              .split(",")
              .map((part) => part.trim())
              .filter(Boolean),
          ),
        ),
  )
  .superRefine((value, context) => {
    if (value === undefined) {
      return;
    }

    if (value.length > MAX_WISHLIST_IDS) {
      context.addIssue({
        code: "custom",
        message: `Choose up to ${MAX_WISHLIST_IDS} products.`,
      });
    }

    for (const id of value) {
      if (!z.string().uuid().safeParse(id).success) {
        context.addIssue({
          code: "custom",
          message: "Choose valid product ids.",
        });
      }
    }
  });

const productsQuerySchema = z.object({
  category: z.string().trim().min(1).max(200).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  min_price: z.coerce.number().finite().nonnegative().optional(),
  max_price: z.coerce.number().finite().nonnegative().optional(),
  in_stock: optionalBooleanQuery(),
  material: z.string().trim().min(1).max(200).optional(),
  color: z.string().trim().min(1).max(200).optional(),
  on_sale: optionalBooleanQuery(),
  has_image: optionalBooleanQuery(),
  ids: idsQueryField,
  sort: z
    .enum(["newest", "price_asc", "price_desc", "name"])
    .default("newest"),
  featured: optionalBooleanQuery(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(48).default(24),
});

const suggestQuerySchema = z.object({
  q: z.string().trim().min(2).max(40),
});

const deliveryQuerySchema = z.object({
  zip: z
    .string()
    .trim()
    .regex(/^\d{5}$/, "Enter a 5-digit US ZIP code."),
  subtotal_cents: z.coerce
    .number()
    .int()
    .nonnegative()
    .optional(),
});

const cartValidateSchema = z.object({
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        quantity: z.number().int().min(1).max(10),
      }),
    )
    .max(50),
  zip: z
    .string()
    .trim()
    .regex(/^\d{5}$/, "Enter a 5-digit US ZIP code.")
    .optional(),
});

const discountPreviewSchema = z.object({
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        quantity: z.number().int().min(1).max(10),
      }),
    )
    .min(1)
    .max(50),
  discount_code: z.string().trim().min(1).max(64),
});

const discountPreviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: { error: "Too many discount attempts. Please try again shortly." },
});

const DISCOUNT_PREVIEW_ERRORS = {
  inactive: "That discount code is not valid.",
  not_started: "That discount code is not active yet.",
  expired: "That discount code has expired.",
  min_order: "Your order does not meet the minimum for that discount code.",
  usage_limit: "That discount code has reached its usage limit.",
  invalid_value: "That discount code is not valid.",
} as const;

function serializeDeliveryZone(zone: DeliveryZoneRow) {
  return {
    name: zone.name,
    zip_start: zone.zipStart,
    zip_end: zone.zipEnd,
    fee_cents: zone.feeCents,
    free_over_cents: zone.freeOverCents,
  };
}

async function computeDeliveryCheck(
  zip: string,
  subtotalCents: number,
): Promise<PublicDeliveryCheck> {
  if (deliveryRestrictionForZip(zip)) {
    return {
      available: false,
      zone: null,
      subtotal_cents: subtotalCents,
      fee_cents: null,
      is_free: false,
      free_over_cents: null,
      amount_to_free_cents: null,
    };
  }

  const { zone, computation } = await computeDeliveryQuote(
    db!,
    zip,
    subtotalCents,
  );

  if (!zone) {
    return {
      available: false,
      zone: null,
      subtotal_cents: subtotalCents,
      fee_cents: null,
      is_free: false,
      free_over_cents: null,
      amount_to_free_cents: null,
    };
  }

  return {
    available: true,
    zone: serializeDeliveryZone(zone),
    subtotal_cents: subtotalCents,
    fee_cents: computation.feeCents,
    is_free: computation.isFree,
    free_over_cents: computation.freeOverCents,
    amount_to_free_cents: computation.amountToFreeCents,
  };
}

async function deliveryForOptionalZip(
  zip: string | undefined,
  subtotalCents: number,
): Promise<PublicDeliveryCheck | null> {
  if (!zip) {
    return null;
  }

  return computeDeliveryCheck(zip, subtotalCents);
}

export const publicRouter = Router();

publicRouter.use(publicRateLimiter);

publicRouter.get(
  "/categories",
  cacheGet,
  async (_req: Request, res: Response) => {
    if (!requireDatabase(res)) {
      return;
    }

    try {
      const rows = await db!
        .select()
        .from(categories)
        .where(eq(categories.isActive, true))
        .orderBy(asc(categories.sortOrder), asc(categories.name));

      const counts = await db!
        .select({ categoryId: products.categoryId, value: count() })
        .from(products)
        .where(eq(products.status, "active"))
        .groupBy(products.categoryId);

      const ownCount = new Map(
        counts.map((row) => [row.categoryId, Number(row.value)]),
      );

      type Node = {
        id: string;
        name: string;
        slug: string;
        image_url: string | null;
        focal_x: number;
        focal_y: number;
        description: string | null;
        sort_order: number;
        product_count: number;
        children: Node[];
      };

      const nodes = new Map<string, Node>();

      for (const category of rows) {
        nodes.set(category.id, {
          id: category.id,
          name: category.name,
          slug: category.slug,
          image_url: resolveMediaUrl(
            category.imageStoragePath,
            category.imageUrl,
          ),
          focal_x: category.focalX ?? 50,
          focal_y: category.focalY ?? 50,
          description: category.description,
          sort_order: category.sortOrder,
          product_count: ownCount.get(category.id) ?? 0,
          children: [],
        });
      }

      const roots: Node[] = [];

      for (const category of rows) {
        const node = nodes.get(category.id)!;
        const parent = category.parentId
          ? nodes.get(category.parentId)
          : undefined;

        if (parent) {
          parent.children.push(node);
        } else {
          roots.push(node);
        }
      }

      function addChildCounts(node: Node): number {
        let total = node.product_count;
        for (const child of node.children) {
          total += addChildCounts(child);
        }
        node.product_count = total;
        return total;
      }

      for (const root of roots) {
        addChildCounts(root);
      }

      type SerializedNode = {
        id: string;
        name: string;
        slug: string;
        image_url: string | null;
        focal_x: number;
        focal_y: number;
        description: string | null;
        product_count: number;
        children: SerializedNode[];
      };

      function serializeNode(node: Node): SerializedNode {
        return {
          id: node.id,
          name: node.name,
          slug: node.slug,
          image_url: node.image_url,
          focal_x: node.focal_x,
          focal_y: node.focal_y,
          description: node.description,
          product_count: node.product_count,
          children: node.children.map(serializeNode),
        };
      }

      res.json(roots.map(serializeNode));
    } catch (error) {
      sendError(res, error, "Failed to load public categories");
    }
  },
);

publicRouter.get(
  "/search/suggest",
  async (req: Request, res: Response) => {
    const parsed = suggestQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    try {
      const term = `%${escapeLikePattern(parsed.data.q)}%`;
      const query = parsed.data.q.toLowerCase();
      const activeProductRows = await db!
        .select({ product: products, categoryName: categories.name })
        .from(products)
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(eq(products.status, "active"))
        .orderBy(asc(products.name));
      const productRows = activeProductRows
        .filter(
          (row) =>
            row.product.name.toLowerCase().includes(query) ||
            (row.product.sku ?? "").toLowerCase().includes(query) ||
            formatProductDisplayName(row.product.name)
              .toLowerCase()
              .includes(query),
        )
        .slice(0, 6);

      const images = await primaryImagesByProduct(
        db!,
        productRows.map((row) => row.product.id),
      );

      const categoryRows = await db!
        .select({ name: categories.name, slug: categories.slug })
        .from(categories)
        .where(
          and(
            eq(categories.isActive, true),
            ilike(categories.name, term),
          ),
        )
        .orderBy(asc(categories.name))
        .limit(4);

      res.set("Cache-Control", "public, max-age=30");
      res.json({
        products: productRows.map((row) => {
          const primary = images.get(row.product.id);

          return {
            name: row.product.name,
            slug: row.product.slug,
            category_name: row.categoryName,
            price_cents: row.product.priceCents,
            sale_price_cents: row.product.salePriceCents,
            primary_image_url: primary?.url ?? null,
            primary_image_focal_x: primary?.focalX ?? 50,
            primary_image_focal_y: primary?.focalY ?? 50,
            in_stock:
              row.product.madeToOrder || row.product.stockQty > 0,
          };
        }),
        categories: categoryRows,
      });
    } catch (error) {
      sendError(res, error, "Failed to load search suggestions");
    }
  },
);

publicRouter.get(
  "/products",
  cacheGet,
  async (req: Request, res: Response) => {
    const parsed = productsQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    const {
      category,
      q,
      min_price,
      max_price,
      in_stock,
      material,
      color,
      on_sale,
      has_image,
      ids,
      sort,
      featured,
      page,
      page_size,
    } = parsed.data;

    try {
      const conditions: SQL[] = [eq(products.status, "active")];

      if (ids !== undefined) {
        if (ids.length === 0) {
          res.json({
            items: [],
            total: 0,
            page: 1,
            page_size: 0,
            facets: {
              min_price: null,
              max_price: null,
              materials: [],
              colors: [],
            },
          });
          return;
        }

        conditions.push(inArray(products.id, ids));
      }

      if (category) {
        const [categoryRow] = await db!
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.slug, category),
              eq(categories.isActive, true),
            ),
          )
          .limit(1);

        if (!categoryRow) {
          conditions.push(sql`false`);
        } else {
          const children = await db!
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.parentId, categoryRow.id));

          conditions.push(
            inArray(products.categoryId, [
              categoryRow.id,
              ...children.map((child) => child.id),
            ]),
          );
        }
      }

      if (q) {
        const query = q.toLowerCase();
        const searchableRows = await db!
          .select({
            id: products.id,
            name: products.name,
            description: products.description,
            sku: products.sku,
          })
          .from(products)
          .where(eq(products.status, "active"));
        const matchedIds = searchableRows
          .filter(
            (row) =>
              row.name.toLowerCase().includes(query) ||
              (row.description ?? "").toLowerCase().includes(query) ||
              (row.sku ?? "").toLowerCase().includes(query) ||
              formatProductDisplayName(row.name)
                .toLowerCase()
                .includes(query),
          )
          .map((row) => row.id);

        conditions.push(
          matchedIds.length > 0
            ? inArray(products.id, matchedIds)
            : sql`false`,
        );
      }

      const effectivePrice = sql<number>`coalesce(${products.salePriceCents}, ${products.priceCents})`;

      if (min_price !== undefined) {
        conditions.push(gte(effectivePrice, dollarsToCents(min_price)));
      }

      if (max_price !== undefined) {
        conditions.push(lte(effectivePrice, dollarsToCents(max_price)));
      }

      if (in_stock === true) {
        conditions.push(
          sql`(${products.madeToOrder} or ${products.stockQty} > 0)`,
        );
      } else if (in_stock === false) {
        conditions.push(
          sql`(not ${products.madeToOrder} and ${products.stockQty} = 0)`,
        );
      }

      if (material) {
        conditions.push(
          productAttributeFilter(products.material, material, "material"),
        );
      }

      if (color) {
        conditions.push(
          productAttributeFilter(products.color, color, "color"),
        );
      }

      if (on_sale === true) {
        conditions.push(
          and(
            isNotNull(products.salePriceCents),
            lt(products.salePriceCents, products.priceCents),
          )!,
        );
      }

      if (featured !== undefined) {
        conditions.push(eq(products.isFeatured, featured));
      }

      if (has_image === true) {
        conditions.push(
          sql`exists (select 1 from ${productImages} where ${productImages.productId} = ${products.id})`,
        );
      } else if (has_image === false) {
        conditions.push(
          sql`not exists (select 1 from ${productImages} where ${productImages.productId} = ${products.id})`,
        );
      }

      const where = and(...conditions);

      const orderBy = (() => {
        switch (sort) {
          case "price_asc":
            return [asc(effectivePrice), asc(products.name)];
          case "price_desc":
            return [desc(effectivePrice), asc(products.name)];
          case "name":
            return [asc(products.name)];
          default:
            return [desc(products.createdAt)];
        }
      })();

      const [totalRow] = await db!
        .select({ value: count() })
        .from(products)
        .where(where);

      const limit = ids !== undefined ? ids.length : page_size;
      const offset = ids !== undefined ? 0 : (page - 1) * page_size;

      const rows = await db!
        .select({
          product: products,
          categoryName: categories.name,
          categorySlug: categories.slug,
        })
        .from(products)
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset);

      const rowsById = new Map(
        rows.map((row) => [row.product.id, row]),
      );
      const orderedRows =
        ids !== undefined
          ? ids.flatMap((id) => {
              const row = rowsById.get(id);

              return row ? [row] : [];
            })
          : rows;

      const images = await primaryImagesByProduct(
        db!,
        orderedRows.map((row) => row.product.id),
      );

      const [priceFacet] = await db!
        .select({
          minPrice: min(effectivePrice),
          maxPrice: max(effectivePrice),
        })
        .from(products)
        .where(where);

      const materialRows = await db!
        .selectDistinct({ material: products.material })
        .from(products)
        .where(and(where, isNotNull(products.material)))
        .orderBy(asc(products.material));

      const colorRows = await db!
        .selectDistinct({ color: products.color })
        .from(products)
        .where(and(where, isNotNull(products.color)))
        .orderBy(asc(products.color));

      res.json({
        items: orderedRows.map((row) =>
          serializePublicProductCard(
            row,
            images.get(row.product.id) ?? null,
          ),
        ),
        total: Number(totalRow?.value ?? 0),
        page: ids !== undefined ? 1 : page,
        page_size: ids !== undefined ? ids.length : page_size,
        facets: {
          min_price: centsToDollars(priceFacet?.minPrice ?? null),
          max_price: centsToDollars(priceFacet?.maxPrice ?? null),
          materials: buildProductAttributeFacets(
            materialRows.map((row) => row.material),
            "material",
          ),
          colors: buildProductAttributeFacets(
            colorRows.map((row) => row.color),
            "color",
          ),
        },
      });
    } catch (error) {
      sendError(res, error, "Failed to load public products");
    }
  },
);

publicRouter.get(
  "/products/:slug",
  cacheGet,
  async (req: Request, res: Response) => {
    const slug = z
      .string()
      .trim()
      .min(1)
      .max(200)
      .safeParse(req.params.slug);

    if (!slug.success) {
      res.status(400).json({ error: "A valid product slug is required." });
      return;
    }

    const query = productDetailQuerySchema.safeParse(req.query);

    if (!query.success) {
      sendValidationError(res, query.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    const relatedBucket =
      query.data.related_bucket ??
      Math.floor(Date.now() / RELATED_PRODUCTS_BUCKET_MS);

    try {
      const [row] = await db!
        .select({
          product: products,
          categoryName: categories.name,
          categorySlug: categories.slug,
          categoryParentId: categories.parentId,
        })
        .from(products)
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(
          and(
            eq(products.slug, slug.data),
            eq(products.status, "active"),
          ),
        )
        .limit(1);

      if (!row) {
        res.status(404).json({ error: "Product not found." });
        return;
      }

      const images = await db!
        .select({
          id: productImages.id,
          url: productImages.url,
          storagePath: productImages.storagePath,
          altText: productImages.altText,
          focalX: productImages.focalX,
          focalY: productImages.focalY,
          sortOrder: productImages.sortOrder,
        })
        .from(productImages)
        .where(eq(productImages.productId, row.product.id))
        .orderBy(
          asc(productImages.sortOrder),
          asc(productImages.createdAt),
        );

      const breadcrumb: Array<{ name: string; slug: string }> = [];

      if (row.categoryName && row.categorySlug) {
        if (row.categoryParentId) {
          const [parent] = await db!
            .select({ name: categories.name, slug: categories.slug })
            .from(categories)
            .where(eq(categories.id, row.categoryParentId))
            .limit(1);

          if (parent) {
            breadcrumb.push(parent);
          }
        }

        breadcrumb.push({
          name: row.categoryName,
          slug: row.categorySlug,
        });
      }

      const related = await loadRelatedProducts(
        {
          id: row.product.id,
          categoryId: row.product.categoryId,
          categoryParentId: row.categoryParentId,
        },
        relatedBucket,
      );

      res.json({
        id: row.product.id,
        name: row.product.name,
        slug: row.product.slug,
        description: row.product.description
          ? formatProductDescription(row.product.description)
          : row.product.description,
        key_features: (row.product.keyFeatures ?? []).map((feature) =>
          formatProductDescription(feature),
        ),
        price_cents: row.product.priceCents,
        sale_price_cents: row.product.salePriceCents,
        in_stock: row.product.madeToOrder || row.product.stockQty > 0,
        max_order_qty: maxPurchasableQty(
          row.product.stockQty,
          row.product.madeToOrder,
        ),
        made_to_order: row.product.madeToOrder,
        material: row.product.material,
        color: row.product.color,
        style: row.product.style,
        assembly_required: row.product.assemblyRequired,
        dimensions: {
          width_in: numericValue(row.product.widthIn),
          depth_in: numericValue(row.product.depthIn),
          height_in: numericValue(row.product.heightIn),
          weight_lb: numericValue(row.product.weightLb),
          text: row.product.dimensionsText,
        },
        images: images.map((image) => ({
          id: image.id,
          url: resolveMediaUrl(image.storagePath, image.url) ?? image.url,
          alt_text: image.altText,
          focal_x: image.focalX ?? 50,
          focal_y: image.focalY ?? 50,
          sort_order: image.sortOrder,
        })),
        category: row.categoryName
          ? { name: row.categoryName, slug: row.categorySlug }
          : null,
        breadcrumb,
        seo_title: row.product.seoTitle,
        seo_description: row.product.seoDescription
          ? formatProductDescription(row.product.seoDescription)
          : row.product.seoDescription,
        related_products: related,
      });
    } catch (error) {
      sendError(res, error, "Failed to load public product");
    }
  },
);

publicRouter.post(
  "/cart/validate",
  async (req: Request, res: Response) => {
    const parsed = cartValidateSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    res.set("Cache-Control", "no-store");

    try {
      const requested = new Map<string, number>();

      for (const item of parsed.data.items) {
        requested.set(
          item.product_id,
          (requested.get(item.product_id) ?? 0) + item.quantity,
        );
      }

      const productIds = Array.from(requested.keys());

      if (productIds.length === 0) {
        res.json({
          items: [],
          unavailable: [],
          subtotal_cents: 0,
          delivery: await deliveryForOptionalZip(parsed.data.zip, 0),
        });
        return;
      }

      const rows = await db!
        .select()
        .from(products)
        .where(inArray(products.id, productIds));

      const productsById = new Map(rows.map((row) => [row.id, row]));
      const activeRows = rows.filter((row) => row.status === "active");
      const primaryImages = await primaryImagesByProduct(
        db!,
        activeRows.map((row) => row.id),
      );
      const categoryIds = Array.from(
        new Set(
          activeRows
            .map((row) => row.categoryId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const categoryRows =
        categoryIds.length > 0
          ? await db!
              .select({ id: categories.id, name: categories.name })
              .from(categories)
              .where(inArray(categories.id, categoryIds))
          : [];
      const categoryNames = new Map(
        categoryRows.map((row) => [row.id, row.name]),
      );

      const unavailable: string[] = [];
      const items: Array<{
        id: string;
        slug: string;
        name: string;
        category_name: string | null;
        price_cents: number;
        sale_price_cents: number | null;
        effective_price_cents: number;
        primary_image_url: string | null;
        primary_image_focal_x: number;
        primary_image_focal_y: number;
        in_stock: boolean;
        made_to_order: boolean;
        available: true;
        max_qty: number;
        clamped_qty: number;
        qty_adjusted: boolean;
      }> = [];
      let subtotalCents = 0;

      for (const [productId, quantity] of requested) {
        const product = productsById.get(productId);

        if (!product || product.status !== "active") {
          unavailable.push(productId);
          continue;
        }

        const maxQty = maxPurchasableQty(
          product.stockQty,
          product.madeToOrder,
        );
        const clampedQty = Math.min(quantity, maxQty);
        const inStock = product.madeToOrder || product.stockQty > 0;
        const effectivePriceCents =
          product.salePriceCents ?? product.priceCents;

        const primaryImage = primaryImages.get(product.id);

        items.push({
          id: product.id,
          slug: product.slug,
          name: product.name,
          category_name: product.categoryId
            ? categoryNames.get(product.categoryId) ?? null
            : null,
          price_cents: product.priceCents,
          sale_price_cents: product.salePriceCents,
          effective_price_cents: effectivePriceCents,
          primary_image_url: primaryImage?.url ?? null,
          primary_image_focal_x: primaryImage?.focalX ?? 50,
          primary_image_focal_y: primaryImage?.focalY ?? 50,
          in_stock: inStock,
          made_to_order: product.madeToOrder,
          available: true,
          max_qty: maxQty,
          clamped_qty: clampedQty,
          qty_adjusted: clampedQty < quantity,
        });

        subtotalCents += effectivePriceCents * clampedQty;
      }

      const delivery = await deliveryForOptionalZip(
        parsed.data.zip,
        subtotalCents,
      );

      res.json({
        items,
        unavailable,
        subtotal_cents: subtotalCents,
        delivery,
      });
    } catch (error) {
      sendError(res, error, "Failed to validate cart");
    }
  },
);

publicRouter.post(
  "/discount/preview",
  discountPreviewLimiter,
  async (req: Request, res: Response) => {
    const parsed = discountPreviewSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    res.set("Cache-Control", "no-store");

    try {
      const requested = new Map<string, number>();

      for (const item of parsed.data.items) {
        requested.set(
          item.product_id,
          (requested.get(item.product_id) ?? 0) + item.quantity,
        );
      }

      const rows = await db!
        .select({
          id: products.id,
          status: products.status,
          stockQty: products.stockQty,
          madeToOrder: products.madeToOrder,
          priceCents: products.priceCents,
          salePriceCents: products.salePriceCents,
        })
        .from(products)
        .where(inArray(products.id, Array.from(requested.keys())));
      const productsById = new Map(rows.map((row) => [row.id, row]));
      let subtotalCents = 0;

      for (const [productId, quantity] of requested) {
        const product = productsById.get(productId);

        if (
          !product ||
          product.status !== "active" ||
          (!product.madeToOrder && product.stockQty < 1)
        ) {
          continue;
        }

        const unitPriceCents =
          product.salePriceCents ?? product.priceCents;
        subtotalCents += unitPriceCents * quantity;
      }

      const normalizedCode = parsed.data.discount_code
        .trim()
        .toUpperCase();
      const [code] = await db!
        .select()
        .from(discountCodes)
        .where(eq(discountCodes.code, normalizedCode))
        .limit(1);

      if (!code) {
        res.json({
          valid: false,
          error: DISCOUNT_PREVIEW_ERRORS.inactive,
        });
        return;
      }

      const evaluation = evaluateDiscountCode(
        {
          type: code.type,
          value: code.value,
          minOrderCents: code.minOrderCents,
          startsAt: code.startsAt,
          endsAt: code.endsAt,
          usageLimit: code.usageLimit,
          usedCount: code.usedCount,
          isActive: code.isActive,
        },
        subtotalCents,
      );

      if (!evaluation.eligible) {
        res.json({
          valid: false,
          error: DISCOUNT_PREVIEW_ERRORS[evaluation.reason],
        });
        return;
      }

      res.json({
        valid: true,
        code: code.code,
        discount_cents: evaluation.discountCents,
        subtotal_cents: subtotalCents,
      });
    } catch (error) {
      sendError(res, error, "Failed to preview discount");
    }
  },
);

publicRouter.get(
  "/content/home",
  cacheGet,
  async (_req: Request, res: Response) => {
    if (!requireDatabase(res)) {
      return;
    }

    try {
      const now = new Date();

      const rows = await db!
        .select({
          id: contentBlocks.id,
          type: contentBlocks.type,
          title: contentBlocks.title,
          subtitle: contentBlocks.subtitle,
          body: contentBlocks.body,
          imageUrl: contentBlocks.imageUrl,
          storagePath: contentBlocks.storagePath,
          focalX: contentBlocks.focalX,
          focalY: contentBlocks.focalY,
          buttonText: contentBlocks.buttonText,
          linkUrl: contentBlocks.linkUrl,
          sortOrder: contentBlocks.sortOrder,
        })
        .from(contentBlocks)
        .where(
          and(
            eq(contentBlocks.isActive, true),
            or(
              isNull(contentBlocks.startsAt),
              lte(contentBlocks.startsAt, now),
            ),
            or(
              isNull(contentBlocks.endsAt),
              gte(contentBlocks.endsAt, now),
            ),
          ),
        )
        .orderBy(asc(contentBlocks.sortOrder), asc(contentBlocks.createdAt));

      const grouped: Record<
        string,
        Array<{
          id: string;
          type: string;
          title: string | null;
          subtitle: string | null;
          body: string | null;
          image_url: string | null;
          focal_x: number;
          focal_y: number;
          button_text: string | null;
          link_url: string | null;
          sort_order: number;
        }>
      > = {};

      for (const block of rows) {
        const list = grouped[block.type] ?? (grouped[block.type] = []);
        list.push({
          id: block.id,
          type: block.type,
          title: block.title,
          subtitle: block.subtitle,
          body: block.body,
          image_url:
            resolveMediaUrl(block.storagePath, block.imageUrl) ??
            block.imageUrl,
          focal_x: block.focalX ?? 50,
          focal_y: block.focalY ?? 50,
          button_text: block.buttonText,
          link_url: block.linkUrl,
          sort_order: block.sortOrder,
        });
      }

      res.json(grouped);
    } catch (error) {
      sendError(res, error, "Failed to load home content");
    }
  },
);

publicRouter.get(
  "/settings",
  async (_req: Request, res: Response) => {
    if (!requireDatabase(res)) {
      return;
    }

    res.set("Cache-Control", "no-store");

    try {
      const settings = await readStoreSettings(db!);
      const announcement = isAnnouncementBarActive(settings.announcement)
        ? settings.announcement
        : null;
      const activeZones = await db!
        .select({ feeCents: deliveryZones.feeCents })
        .from(deliveryZones)
        .where(eq(deliveryZones.isActive, true));
      const activeFees = Array.from(
        new Set(activeZones.map((zone) => zone.feeCents)),
      );
      const deliveryFeeCents =
        activeFees.length === 1 ? activeFees[0] : null;

      res.json({
        store_name: settings.store_name,
        phone: settings.phone,
        email: settings.email,
        lead_time_text: settings.lead_time_text,
        free_delivery_threshold_cents:
          settings.free_delivery_threshold_cents,
        delivery_fee_cents: deliveryFeeCents,
        show_financing: settings.show_financing,
        store_open: settings.store_open,
        announcement,
      });
    } catch (error) {
      sendError(res, error, "Failed to load store settings");
    }
  },
);

publicRouter.get(
  "/delivery/check",
  async (req: Request, res: Response) => {
    const parsed = deliveryQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!requireDatabase(res)) {
      return;
    }

    try {
      const subtotalCents = parsed.data.subtotal_cents ?? 0;
      const delivery = await computeDeliveryCheck(
        parsed.data.zip,
        subtotalCents,
      );

      res.json(delivery);
    } catch (error) {
      sendError(res, error, "Failed to check delivery availability");
    }
  },
);
