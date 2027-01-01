import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { orderItems, productImages, products } from "../db/schema";
import {
  HttpError,
  PUBLISH_MIN_PRICE_CENTS,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";
import {
  hasCategory,
  hasImage,
  hasPublishNameAndSku,
  priceAboveSupplierCost,
  requireConfirmation,
} from "./bulkPublish";
import { verifyDangerTotp } from "./dangerTotp";
import { deleteImageObjects } from "./imagePipeline";
import {
  buildProductFilterConditions,
  serializeProductFilter,
  type ProductFilter,
} from "./productFilters";

const STATUS_WRITE_CHUNK_SIZE = 400;

const hasFailedPhoto = sql<boolean>`${products.imageDownloadFailureCode} is not null`;

const draftInOrders = sql<boolean>`exists (
  select 1
  from ${orderItems}
  where ${orderItems.productId} = ${products.id}
)`;

function count(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type LiveWebsiteCounts = {
  total: number;
  withPhotos: number;
  withoutPhotos: number;
  failedPhotos: number;
};

export type FilterReasonCounts = {
  missingPrice: number;
  priceNotAboveCost: number;
  missingImage: number;
  missingCategory: number;
  missingNameSku: number;
};

export type CurrentFilterCounts = FilterReasonCounts & {
  total: number;
  live: number;
  drafts: number;
  withPhotos: number;
  noPhoto: number;
  readyToPublish: number;
  notReady: number;
  draftsInOrders: number;
  deletableDrafts: number;
};

export type ProductFilterSummary = {
  liveWebsite: LiveWebsiteCounts;
  currentFilter: CurrentFilterCounts;
};

export async function loadLiveWebsiteCounts(
  executor: Executor,
): Promise<LiveWebsiteCounts> {
  const [row] = await executor
    .select({
      total: sql`count(*)`,
      withPhotos: sql`count(*) filter (where ${hasImage})`,
      withoutPhotos: sql`count(*) filter (where not ${hasImage})`,
      failedPhotos: sql`count(*) filter (where ${hasFailedPhoto})`,
    })
    .from(products)
    .where(eq(products.status, "active"));

  return {
    total: count(row?.total),
    withPhotos: count(row?.withPhotos),
    withoutPhotos: count(row?.withoutPhotos),
    failedPhotos: count(row?.failedPhotos),
  };
}

export async function loadCurrentFilterCounts(
  executor: Executor,
  filter: ProductFilter,
): Promise<CurrentFilterCounts> {
  const conditions = buildProductFilterConditions(filter);
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [row] = await executor
    .select({
      total: sql`count(*)`,
      live: sql`count(*) filter (where ${products.status} = 'active')`,
      drafts: sql`count(*) filter (where ${products.status} = 'draft')`,
      withPhotos: sql`count(*) filter (where ${hasImage})`,
      noPhoto: sql`count(*) filter (where not ${hasImage})`,
      ready: sql`count(*) filter (
        where ${products.status} = 'draft'
          and ${products.priceCents} >= ${PUBLISH_MIN_PRICE_CENTS}
          and ${priceAboveSupplierCost}
          and ${hasCategory}
          and ${hasPublishNameAndSku}
          and ${hasImage}
      )`,
      missingPrice: sql`count(*) filter (
        where ${products.status} = 'draft'
          and ${products.priceCents} < ${PUBLISH_MIN_PRICE_CENTS}
      )`,
      priceNotAboveCost: sql`count(*) filter (
        where ${products.status} = 'draft'
          and ${products.supplierCostCents} is not null
          and ${products.priceCents} <= ${products.supplierCostCents}
      )`,
      missingImage: sql`count(*) filter (
        where ${products.status} = 'draft' and not ${hasImage}
      )`,
      missingCategory: sql`count(*) filter (
        where ${products.status} = 'draft' and not ${hasCategory}
      )`,
      missingNameSku: sql`count(*) filter (
        where ${products.status} = 'draft' and not (${hasPublishNameAndSku})
      )`,
      draftsInOrders: sql`count(*) filter (
        where ${products.status} = 'draft' and ${draftInOrders}
      )`,
    })
    .from(products)
    .where(where);
  const drafts = count(row?.drafts);
  const ready = count(row?.ready);
  const draftsInOrders = count(row?.draftsInOrders);

  return {
    total: count(row?.total),
    live: count(row?.live),
    drafts,
    withPhotos: count(row?.withPhotos),
    noPhoto: count(row?.noPhoto),
    readyToPublish: ready,
    notReady: Math.max(0, drafts - ready),
    missingPrice: count(row?.missingPrice),
    priceNotAboveCost: count(row?.priceNotAboveCost),
    missingImage: count(row?.missingImage),
    missingCategory: count(row?.missingCategory),
    missingNameSku: count(row?.missingNameSku),
    draftsInOrders,
    deletableDrafts: Math.max(0, drafts - draftsInOrders),
  };
}

export async function loadProductFilterSummary(
  executor: Executor,
  filter: ProductFilter,
): Promise<ProductFilterSummary> {
  const [liveWebsite, currentFilter] = await Promise.all([
    loadLiveWebsiteCounts(executor),
    loadCurrentFilterCounts(executor, filter),
  ]);

  return { liveWebsite, currentFilter };
}

export type FilterPublishResult = {
  publishedCount: number;
  matchedDrafts: number;
  skippedNotReady: number;
  reasons: FilterReasonCounts;
};

export async function applyFilterPublish(
  database: Database,
  options: {
    adminId: string;
    filter: ProductFilter;
    confirmation?: string;
  },
): Promise<FilterPublishResult> {
  return database.transaction(async (tx) => {
    const before = await loadCurrentFilterCounts(tx, options.filter);
    const conditions: SQL[] = [
      ...buildProductFilterConditions(options.filter),
      eq(products.status, "draft"),
      gte(products.priceCents, PUBLISH_MIN_PRICE_CENTS),
      priceAboveSupplierCost,
      isNotNull(products.categoryId),
      hasPublishNameAndSku,
      hasImage,
    ];
    const rows = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(...conditions))
      .orderBy(asc(products.id))
      .for("update");
    const ids = rows.map((row) => row.id);

    if (ids.length === 0) {
      throw new HttpError(
        400,
        "No draft products in the current filter are ready to publish.",
      );
    }

    requireConfirmation(ids.length, options.confirmation);
    let updated = 0;
    const now = new Date();

    for (
      let start = 0;
      start < ids.length;
      start += STATUS_WRITE_CHUNK_SIZE
    ) {
      const chunk = ids.slice(start, start + STATUS_WRITE_CHUNK_SIZE);
      const updatedRows = await tx
        .update(products)
        .set({ status: "active", updatedAt: now })
        .where(
          and(
            inArray(products.id, chunk),
            eq(products.status, "draft"),
          ),
        )
        .returning({ id: products.id });

      updated += updatedRows.length;
    }

    const reasons: FilterReasonCounts = {
      missingPrice: before.missingPrice,
      priceNotAboveCost: before.priceNotAboveCost,
      missingImage: before.missingImage,
      missingCategory: before.missingCategory,
      missingNameSku: before.missingNameSku,
    };

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.publish.filter",
      entity: "product_batch",
      entityId: randomUUID(),
      details: {
        filter: serializeProductFilter(options.filter),
        product_ids: ids,
        count: updated,
        matched_drafts: before.drafts,
        skipped_not_ready: before.notReady,
        reasons,
      },
    });

    return {
      publishedCount: updated,
      matchedDrafts: before.drafts,
      skippedNotReady: before.notReady,
      reasons,
    };
  });
}

export type FilterDeleteResult = {
  filter: Record<string, unknown>;
  matchedDrafts: number;
  deletedCount: number;
  keptInOrdersCount: number;
  counts: {
    matched: number;
    deleted: number;
    keptInOrders: number;
    removedPhotoRows: number;
    removedFiles: number;
  };
};

export async function deleteFilterDrafts(
  database: Database,
  options: {
    adminId: string;
    filter: ProductFilter;
    code: string;
    authSecret: string;
    now?: Date;
    deleteFiles?: (paths: string[]) => Promise<void>;
  },
): Promise<FilterDeleteResult> {
  const now = options.now ?? new Date();
  const result = await database.transaction(async (tx) => {
    const conditions: SQL[] = [
      ...buildProductFilterConditions(options.filter),
      eq(products.status, "draft"),
    ];
    const rows = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(...conditions))
      .orderBy(asc(products.id))
      .for("update");

    if (rows.length === 0) {
      throw new HttpError(400, "No draft products match the current filter.");
    }

    const adminId = await verifyDangerTotp(tx, {
      adminId: options.adminId,
      code: options.code,
      authSecret: options.authSecret,
      now,
      subject: "draft products",
    });
    const matchedIds = rows.map((row) => row.id);
    const orderedRows = await tx
      .selectDistinct({ productId: orderItems.productId })
      .from(orderItems)
      .where(inArray(orderItems.productId, matchedIds));
    const orderedIds = new Set(
      orderedRows
        .map((row) => row.productId)
        .filter((id): id is string => Boolean(id)),
    );
    const deleteIds = matchedIds.filter((id) => !orderedIds.has(id));
    const keptIds = matchedIds.filter((id) => orderedIds.has(id));
    const storedImages =
      deleteIds.length > 0
        ? await tx
            .select({
              id: productImages.id,
              storagePath: productImages.storagePath,
            })
            .from(productImages)
            .where(inArray(productImages.productId, deleteIds))
        : [];
    const candidatePaths = [
      ...new Set(
        storedImages
          .map((image) => image.storagePath)
          .filter((path): path is string => Boolean(path)),
      ),
    ];

    if (storedImages.length > 0) {
      await tx
        .delete(productImages)
        .where(inArray(productImages.productId, deleteIds));
    }

    let pathsToDelete: string[] = [];

    if (candidatePaths.length > 0) {
      const stillUsed = await tx
        .select({ storagePath: productImages.storagePath })
        .from(productImages)
        .where(inArray(productImages.storagePath, candidatePaths));
      const usedPaths = new Set(
        stillUsed
          .map((row) => row.storagePath)
          .filter((path): path is string => Boolean(path)),
      );

      pathsToDelete = candidatePaths.filter(
        (storagePath) => !usedPaths.has(storagePath),
      );
    }

    if (deleteIds.length > 0) {
      await tx
        .delete(products)
        .where(inArray(products.id, deleteIds));
    }

    const filterRecord = serializeProductFilter(options.filter);

    await writeAudit(tx, {
      adminUserId: adminId,
      action: "product.draft_delete",
      entity: "product_filter",
      entityId: null,
      details: {
        filter: filterRecord,
        matched_count: rows.length,
        deleted_count: deleteIds.length,
        kept_in_orders_count: keptIds.length,
        removed_photo_rows: storedImages.length,
        removed_file_count: pathsToDelete.length,
        deleted_product_ids: deleteIds,
        kept_product_ids: keptIds,
      },
    });

    return {
      filter: filterRecord,
      matchedDrafts: rows.length,
      deletedCount: deleteIds.length,
      keptInOrdersCount: keptIds.length,
      counts: {
        matched: rows.length,
        deleted: deleteIds.length,
        keptInOrders: keptIds.length,
        removedPhotoRows: storedImages.length,
        removedFiles: pathsToDelete.length,
      },
      pathsToDelete,
    };
  });

  const { pathsToDelete, ...response } = result;

  if (options.deleteFiles) {
    await options.deleteFiles(pathsToDelete);
  } else {
    await deleteImageObjects(pathsToDelete, "product image objects");
  }

  return response;
}
