import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  BULK_PUBLISH_CONFIRM_THRESHOLD,
  BULK_PUBLISH_CONFIRM_WORD,
  BULK_UNPUBLISH_CONFIRM_WORD,
  type BulkPublishBatchSummary,
  type BulkPublishCounts,
  type BulkPublishPreview,
} from "@zayn/shared";
import { auditLog, productImages, products } from "../db/schema";
import {
  HttpError,
  PUBLISH_MIN_PRICE_CENTS,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";

const STATUS_WRITE_CHUNK_SIZE = 400;

export const hasImage = sql<boolean>`exists (
  select 1
  from ${productImages}
  where ${productImages.productId} = ${products.id}
)`;

export const hasCategory = sql<boolean>`${products.categoryId} is not null`;

export const hasPublishNameAndSku = sql<boolean>`btrim(${products.name}) <> ''
  and ${products.sku} is not null
  and btrim(${products.sku}) <> ''`;

export const priceAboveSupplierCost = sql<boolean>`(
  ${products.supplierCostCents} is null
  or ${products.priceCents} > ${products.supplierCostCents}
)`;

function count(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function detailsRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function batchProductIds(details: unknown): string[] {
  const raw = detailsRecord(details).product_ids;

  return Array.isArray(raw)
    ? raw.filter((id): id is string => typeof id === "string")
    : [];
}

async function latestPublishBatch(
  executor: Executor,
): Promise<BulkPublishBatchSummary | null> {
  const [row] = await executor
    .select({
      entityId: auditLog.entityId,
      createdAt: auditLog.createdAt,
      details: auditLog.details,
    })
    .from(auditLog)
    .where(eq(auditLog.action, "product.publish.bulk"))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(1);

  if (!row?.entityId) {
    return null;
  }

  const [undo] = await executor
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "product.publish.bulk.undo"),
        eq(auditLog.entityId, row.entityId),
      ),
    )
    .limit(1);

  return {
    id: row.entityId,
    productCount: batchProductIds(row.details).length,
    createdAt: row.createdAt,
    undone: Boolean(undo),
  };
}

function supplierCondition(
  supplierId?: string | null,
): SQL | undefined {
  return supplierId ? eq(products.supplierId, supplierId) : undefined;
}

async function loadCounts(
  executor: Executor,
  supplierId?: string | null,
): Promise<BulkPublishCounts> {
  const supplierFilter = supplierCondition(supplierId);
  const draftWhere = supplierFilter
    ? and(eq(products.status, "draft"), supplierFilter)
    : eq(products.status, "draft");
  const [row] = await executor
    .select({
      draftTotal: sql`count(*)`,
      ready: sql`count(*) filter (
        where ${products.priceCents} >= ${PUBLISH_MIN_PRICE_CENTS}
          and ${priceAboveSupplierCost}
          and ${hasCategory}
          and ${hasPublishNameAndSku}
          and ${hasImage}
      )`,
      missingPrice: sql`count(*) filter (
        where ${products.priceCents} < ${PUBLISH_MIN_PRICE_CENTS}
      )`,
      priceNotAboveCost: sql`count(*) filter (
        where ${products.supplierCostCents} is not null
          and ${products.priceCents} <= ${products.supplierCostCents}
      )`,
      missingImage: sql`count(*) filter (where not ${hasImage})`,
      missingCategory: sql`count(*) filter (where not ${hasCategory})`,
      missingNameSku: sql`count(*) filter (where not (${hasPublishNameAndSku}))`,
    })
    .from(products)
    .where(draftWhere);
  const activeWhere = supplierFilter
    ? and(eq(products.status, "active"), supplierFilter)
    : eq(products.status, "active");
  const [activeRow] = await executor
    .select({ activeTotal: sql`count(*)` })
    .from(products)
    .where(activeWhere);
  const draftTotal = count(row?.draftTotal);
  const ready = count(row?.ready);

  return {
    draftTotal,
    ready,
    notReady: Math.max(0, draftTotal - ready),
    missingPrice: count(row?.missingPrice),
    priceNotAboveCost: count(row?.priceNotAboveCost),
    missingImage: count(row?.missingImage),
    missingCategory: count(row?.missingCategory),
    missingNameSku: count(row?.missingNameSku),
    activeTotal: count(activeRow?.activeTotal),
  };
}

export async function previewBulkPublish(
  executor: Executor,
  supplierId?: string | null,
): Promise<BulkPublishPreview> {
  return {
    counts: await loadCounts(executor, supplierId),
    lastBatch: await latestPublishBatch(executor),
  };
}

async function loadPublishableIds(
  executor: Executor,
  supplierId?: string | null,
): Promise<string[]> {
  const conditions = [
    eq(products.status, "draft"),
    gte(products.priceCents, PUBLISH_MIN_PRICE_CENTS),
    priceAboveSupplierCost,
    isNotNull(products.categoryId),
    hasPublishNameAndSku,
    hasImage,
  ];
  const supplierFilter = supplierCondition(supplierId);

  if (supplierFilter) {
    conditions.push(supplierFilter);
  }

  const rows = await executor
    .select({ id: products.id })
    .from(products)
    .where(and(...conditions))
    .orderBy(asc(products.id))
    .for("update");

  return rows.map((row) => row.id);
}

async function writeStatus(
  executor: Executor,
  ids: string[],
  status: "active" | "draft",
): Promise<number> {
  let updated = 0;

  for (
    let start = 0;
    start < ids.length;
    start += STATUS_WRITE_CHUNK_SIZE
  ) {
    const chunk = ids.slice(start, start + STATUS_WRITE_CHUNK_SIZE);
    const rows = await executor
      .update(products)
      .set({ status, updatedAt: new Date() })
      .where(inArray(products.id, chunk))
      .returning({ id: products.id });

    updated += rows.length;
  }

  return updated;
}

export function requireConfirmation(
  countToChange: number,
  confirmation: string | undefined,
  word = BULK_PUBLISH_CONFIRM_WORD,
) {
  if (
    countToChange > BULK_PUBLISH_CONFIRM_THRESHOLD &&
    confirmation !== word
  ) {
    throw new HttpError(
      400,
      `This will change ${countToChange} products. Type ${word} to confirm.`,
    );
  }
}

export type ApplyBulkPublishResult = {
  batchId: string;
  publishedCount: number;
  counts: BulkPublishCounts;
};

export async function applyBulkPublish(
  database: Database,
  options: {
    adminId: string;
    supplierId?: string | null;
    includeWithoutPhoto?: boolean;
    confirmation?: string;
  },
): Promise<ApplyBulkPublishResult> {
  return database.transaction(async (tx) => {
    const counts = await loadCounts(tx, options.supplierId);
    const ids = await loadPublishableIds(tx, options.supplierId);

    if (ids.length === 0) {
      throw new HttpError(
        400,
        "No draft products are ready to publish with the current options.",
      );
    }

    requireConfirmation(ids.length, options.confirmation);
    await writeStatus(tx, ids, "active");

    const batchId = randomUUID();

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.publish.bulk",
      entity: "product_batch",
      entityId: batchId,
      details: {
        product_ids: ids,
        count: ids.length,
        supplier_id: options.supplierId ?? null,
        include_without_photo: false,
      },
    });

    return { batchId, publishedCount: ids.length, counts };
  });
}

export type ApplyBulkUnpublishResult = {
  batchId: string;
  unpublishedCount: number;
};

export async function applyBulkUnpublish(
  database: Database,
  options: {
    adminId: string;
    supplierId?: string | null;
    confirmation?: string;
  },
): Promise<ApplyBulkUnpublishResult> {
  return database.transaction(async (tx) => {
    const conditions: SQL[] = [eq(products.status, "active")];
    const supplierFilter = supplierCondition(options.supplierId);

    if (supplierFilter) {
      conditions.push(supplierFilter);
    }

    const rows = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(...conditions))
      .orderBy(asc(products.id))
      .for("update");
    const ids = rows.map((row) => row.id);

    if (ids.length === 0) {
      throw new HttpError(400, "No active products to unpublish.");
    }

    requireConfirmation(
      ids.length,
      options.confirmation,
      BULK_UNPUBLISH_CONFIRM_WORD,
    );
    await writeStatus(tx, ids, "draft");

    const batchId = randomUUID();

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.unpublish.bulk",
      entity: "product_batch",
      entityId: batchId,
      details: {
        product_ids: ids,
        count: ids.length,
        supplier_id: options.supplierId ?? null,
      },
    });

    return { batchId, unpublishedCount: ids.length };
  });
}

export type UndoBulkPublishResult = {
  batchId: string;
  restoredCount: number;
};

export async function undoBulkPublish(
  database: Database,
  options: { adminId: string; confirmation?: string },
): Promise<UndoBulkPublishResult> {
  return database.transaction(async (tx) => {
    const batch = await latestPublishBatch(tx);

    if (!batch) {
      throw new HttpError(404, "There is no bulk publish to undo.");
    }

    if (batch.undone) {
      throw new HttpError(
        409,
        "The last bulk publish was already undone.",
      );
    }

    const [publishRow] = await tx
      .select({ details: auditLog.details })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "product.publish.bulk"),
          eq(auditLog.entityId, batch.id),
        ),
      )
      .limit(1);

    const ids = batchProductIds(publishRow?.details);

    if (ids.length === 0) {
      throw new HttpError(404, "The last bulk publish has no products.");
    }

    requireConfirmation(ids.length, options.confirmation);
    const restoredCount = await writeStatus(tx, ids, "draft");

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.publish.bulk.undo",
      entity: "product_batch",
      entityId: batch.id,
      details: {
        batch_id: batch.id,
        product_ids: ids,
        restored_count: restoredCount,
      },
    });

    return { batchId: batch.id, restoredCount };
  });
}
