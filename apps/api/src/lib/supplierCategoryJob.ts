import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { db, type Database } from "../db/client";
import {
  categories,
  productImages,
  products,
  supplierCategoryFetchItems,
  supplierCategoryFetchJobs,
  supplierCategoryMappings,
  supplierPageBreadcrumbs,
  type SupplierCategoryFetchJob,
} from "../db/schema";
import { HttpError, type Executor } from "./adminCatalog";
import { fetchSupplierPage } from "./supplierPageFetch";
import {
  isNameBasedSupplierCategory,
  suggestCategoryForSupplierCategory,
  suggestCategoryFromProductName,
} from "./supplierCategorySuggest";
import {
  runSupplierCategoryFetchJob,
  type CategoryFetchItemRow,
  type CategoryFetchRepository,
  type CategoryFetchRunSummary,
  type CategoryFetchRunnerDeps,
} from "./supplierCategoryFetch";
import {
  resolveProviderForPageUrl,
  unsupportedPageUrlReason,
} from "./supplierPhotoProviders";

export function createSupplierCategoryFetchRepository(
  database: Database,
): CategoryFetchRepository {
  return {
    async getJob(jobId) {
      const [row] = await database
        .select({
          id: supplierCategoryFetchJobs.id,
          cancelRequested: supplierCategoryFetchJobs.cancelRequested,
          status: supplierCategoryFetchJobs.status,
        })
        .from(supplierCategoryFetchJobs)
        .where(eq(supplierCategoryFetchJobs.id, jobId))
        .limit(1);

      return row ?? null;
    },

    async recoverProcessingItems(jobId) {
      await database
        .update(supplierCategoryFetchItems)
        .set({ status: "pending", updatedAt: new Date() })
        .where(
          and(
            eq(supplierCategoryFetchItems.jobId, jobId),
            eq(supplierCategoryFetchItems.status, "processing"),
          ),
        );
    },

    async claimNextItem(jobId) {
      return database.transaction(async (tx) => {
        const [item] = await tx
          .select({
            id: supplierCategoryFetchItems.id,
            jobId: supplierCategoryFetchItems.jobId,
            position: supplierCategoryFetchItems.position,
            productId: supplierCategoryFetchItems.productId,
            sku: supplierCategoryFetchItems.sku,
            productPageUrl: supplierCategoryFetchItems.productPageUrl,
          })
          .from(supplierCategoryFetchItems)
          .where(
            and(
              eq(supplierCategoryFetchItems.jobId, jobId),
              eq(supplierCategoryFetchItems.status, "pending"),
            ),
          )
          .orderBy(asc(supplierCategoryFetchItems.position))
          .limit(1)
          .for("update");

        if (!item) {
          return null;
        }

        await tx
          .update(supplierCategoryFetchItems)
          .set({ status: "processing", updatedAt: new Date() })
          .where(eq(supplierCategoryFetchItems.id, item.id));

        return item as CategoryFetchItemRow;
      });
    },

    async hasPendingItems(jobId) {
      const [row] = await database
        .select({ id: supplierCategoryFetchItems.id })
        .from(supplierCategoryFetchItems)
        .where(
          and(
            eq(supplierCategoryFetchItems.jobId, jobId),
            eq(supplierCategoryFetchItems.status, "pending"),
          ),
        )
        .limit(1);

      return Boolean(row);
    },

    async isCancelRequested(jobId) {
      const [row] = await database
        .select({
          cancelRequested: supplierCategoryFetchJobs.cancelRequested,
        })
        .from(supplierCategoryFetchJobs)
        .where(eq(supplierCategoryFetchJobs.id, jobId))
        .limit(1);

      return row?.cancelRequested === true;
    },

    async updateItemResult(input) {
      const now = new Date();

      await database
        .update(supplierCategoryFetchItems)
        .set({
          status: input.status,
          supplierCategory: input.supplierCategory
            ? input.supplierCategory.slice(0, 300)
            : null,
          reason: input.reason ? input.reason.slice(0, 500) : null,
          processedAt: now,
          updatedAt: now,
        })
        .where(eq(supplierCategoryFetchItems.id, input.itemId));
    },

    async skipRemainingItems(jobId, reason) {
      const now = new Date();

      await database
        .update(supplierCategoryFetchItems)
        .set({
          status: "skipped",
          reason: reason.slice(0, 500),
          processedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(supplierCategoryFetchItems.jobId, jobId),
            inArray(supplierCategoryFetchItems.status, [
              "pending",
              "processing",
            ]),
          ),
        );
    },

    async finishJob(jobId, status, lastError) {
      const now = new Date();

      await database
        .update(supplierCategoryFetchJobs)
        .set({
          status,
          lastError: lastError ? lastError.slice(0, 500) : null,
          finishedAt: now,
          updatedAt: now,
        })
        .where(eq(supplierCategoryFetchJobs.id, jobId));
    },

    async getCachedBreadcrumb(pageUrl) {
      const normalizedUrl = pageUrl.trim();
      const [row] = await database
        .select({
          titleLines: supplierPageBreadcrumbs.titleLines,
          breadcrumbLines: supplierPageBreadcrumbs.breadcrumbLines,
          breadcrumbTrail: supplierPageBreadcrumbs.breadcrumbTrail,
        })
        .from(supplierPageBreadcrumbs)
        .where(
          eq(supplierPageBreadcrumbs.pageUrl, normalizedUrl),
        )
        .limit(1);

      return row ?? null;
    },

    async saveBreadcrumb(pageUrl, breadcrumb) {
      const normalizedUrl = pageUrl.trim();

      if (!normalizedUrl) {
        return;
      }

      await database
        .insert(supplierPageBreadcrumbs)
        .values({
          pageUrl: normalizedUrl,
          titleLines: breadcrumb.titleLines,
          breadcrumbLines: breadcrumb.breadcrumbLines,
          breadcrumbTrail: breadcrumb.breadcrumbTrail,
        })
        .onConflictDoNothing({
          target: supplierPageBreadcrumbs.pageUrl,
        });
    },

    async findReusableCategoryResult(input) {
      const normalizedSku = input.sku.trim().toLowerCase();
      const [row] = await database
        .select({
          status: supplierCategoryFetchItems.status,
          supplierCategory:
            supplierCategoryFetchItems.supplierCategory,
          reason: supplierCategoryFetchItems.reason,
        })
        .from(supplierCategoryFetchItems)
        .where(
          and(
            sql`lower(btrim(${supplierCategoryFetchItems.sku})) = ${normalizedSku}`,
            inArray(supplierCategoryFetchItems.status, [
              "done",
              "manual",
            ]),
            sql`${supplierCategoryFetchItems.jobId} <> ${input.jobId}`,
            input.productId
              ? or(
                  eq(
                    supplierCategoryFetchItems.productPageUrl,
                    input.pageUrl,
                  ),
                  and(
                    eq(
                      supplierCategoryFetchItems.productId,
                      input.productId,
                    ),
                    or(
                      isNull(
                        supplierCategoryFetchItems.productPageUrl,
                      ),
                      sql`btrim(${supplierCategoryFetchItems.productPageUrl}) = ''`,
                    ),
                  ),
                )
              : eq(
                  supplierCategoryFetchItems.productPageUrl,
                  input.pageUrl,
                ),
          ),
        )
        .orderBy(
          desc(supplierCategoryFetchItems.processedAt),
          desc(supplierCategoryFetchItems.createdAt),
        )
        .limit(1);

      if (!row) {
        return null;
      }

      if (
        row.status === "done" &&
        !(row.supplierCategory ?? "").trim()
      ) {
        return null;
      }

      return {
        status: row.status as "done" | "manual",
        supplierCategory: row.supplierCategory ?? null,
        reason: row.reason ?? null,
      };
    },
  };
}

export type SupplierCategoryFetchJobSnapshot = {
  id: string;
  provider: string;
  status: string;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  last_error: string | null;
  total_items: number;
  processed_items: number;
  done_items: number;
  manual_items: number;
  skipped_items: number;
  failed_items: number;
};

export type SupplierCategoryNameSuggestionItem = {
  product_id: string | null;
  sku: string;
  name: string | null;
  supplier_category: string | null;
  reason: string | null;
};

export type SupplierCategoryNameSuggestionGroup = {
  category_id: string | null;
  category_name: string | null;
  count: number;
  items: SupplierCategoryNameSuggestionItem[];
};

export type SupplierCategoryFetchResults = {
  job: SupplierCategoryFetchJobSnapshot;
  categories: Array<{ supplier_category: string; count: number }>;
  manual_items: Array<{
    product_id: string | null;
    sku: string;
    name: string | null;
    reason: string | null;
  }>;
  failed_items: Array<{
    product_id: string | null;
    sku: string;
    product_page_url: string | null;
    reason: string | null;
  }>;
  saved_mapping: Record<string, string>;
  suggested_mapping: Record<string, string>;
  name_suggestions: SupplierCategoryNameSuggestionGroup[];
};

type JobCounts = {
  total: number;
  processed: number;
  done: number;
  manual: number;
  skipped: number;
  failed: number;
};

function serializeDate(
  value: Date | string | null | undefined,
): string | null {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function readJobCounts(
  database: Database,
  jobId: string,
): Promise<JobCounts> {
  const result = await database.execute(sql`
    select
      cast(count(*) as integer) as total,
      cast(count(*) filter (where status in ('done', 'manual', 'skipped', 'failed')) as integer) as processed,
      cast(count(*) filter (where status = 'done') as integer) as done,
      cast(count(*) filter (where status = 'manual') as integer) as manual,
      cast(count(*) filter (where status = 'skipped') as integer) as skipped,
      cast(count(*) filter (where status = 'failed') as integer) as failed
    from supplier_category_fetch_items
    where job_id = ${jobId}
  `);
  const rows = result as unknown as JobCounts[];
  const row = rows[0];

  return {
    total: Number(row?.total ?? 0),
    processed: Number(row?.processed ?? 0),
    done: Number(row?.done ?? 0),
    manual: Number(row?.manual ?? 0),
    skipped: Number(row?.skipped ?? 0),
    failed: Number(row?.failed ?? 0),
  };
}

async function serializeJob(
  database: Database,
  job: SupplierCategoryFetchJob,
): Promise<SupplierCategoryFetchJobSnapshot> {
  const counts = await readJobCounts(database, job.id);

  return {
    id: job.id,
    provider: job.provider,
    status: job.status,
    cancel_requested: job.cancelRequested,
    created_at: serializeDate(job.createdAt) ?? "",
    started_at: serializeDate(job.startedAt),
    finished_at: serializeDate(job.finishedAt),
    last_error: job.lastError ?? null,
    total_items: counts.total,
    processed_items: counts.processed,
    done_items: counts.done,
    manual_items: counts.manual,
    skipped_items: counts.skipped,
    failed_items: counts.failed,
  };
}

async function listTargetItems(executor: Executor): Promise<
  Array<{
    productId: string;
    sku: string;
    productPageUrl: string;
    providerId: string;
  }>
> {
  const rows = await executor
    .select({
      id: products.id,
      sku: products.sku,
      productPageUrl: products.productPageUrl,
    })
    .from(products)
    .where(
      and(
        eq(products.status, "draft"),
        isNull(products.categoryId),
        isNotNull(products.sku),
        sql`btrim(${products.sku}) <> ''`,
        isNotNull(products.productPageUrl),
        sql`btrim(${products.productPageUrl}) <> ''`,
        sql`exists (
          select 1 from ${productImages}
          where ${productImages.productId} = ${products.id}
        )`,
      ),
    )
    .orderBy(asc(products.createdAt), asc(products.id));
  const items: Array<{
    productId: string;
    sku: string;
    productPageUrl: string;
    providerId: string;
  }> = [];

  for (const row of rows) {
    const sku = (row.sku ?? "").trim();
    const productPageUrl = (row.productPageUrl ?? "").trim();

    if (!sku || !productPageUrl) {
      continue;
    }

    const provider = resolveProviderForPageUrl(productPageUrl);

    if (!provider) {
      continue;
    }

    items.push({
      productId: row.id,
      sku,
      productPageUrl,
      providerId: provider.id,
    });
  }

  return items;
}

export type SupplierCategoryFetchStartInput = {
  adminId: string;
};

export type SupplierCategoryFetchJobOverrides = {
  fetchPage?: CategoryFetchRunnerDeps["fetchPage"];
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  autoLaunch?: boolean;
};

export function createSupplierCategoryFetchJobService(
  database: Database | null,
  overrides: SupplierCategoryFetchJobOverrides = {},
) {
  const activeRuns = new Map<
    string,
    Promise<CategoryFetchRunSummary | null>
  >();
  const repository = database
    ? createSupplierCategoryFetchRepository(database)
    : null;

  function requireDatabase(): Database {
    if (!database) {
      throw new HttpError(500, "Database is not configured");
    }

    return database;
  }

  function launch(jobId: string): Promise<CategoryFetchRunSummary | null> {
    const existing = activeRuns.get(jobId);

    if (existing) {
      return existing;
    }

    if (!database || !repository) {
      return Promise.resolve(null);
    }

    const fetchPage =
      overrides.fetchPage ??
      (async (url, provider) => {
        const result = await fetchSupplierPage(url, { provider });

        return { finalUrl: result.finalUrl, html: result.html };
      });
    const promise = runSupplierCategoryFetchJob(jobId, {
      repository,
      fetchPage,
      sleep:
        overrides.sleep ??
        ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: overrides.random ?? Math.random,
      logger: (line) => console.log(`[category-fetch] ${line}`),
    }).finally(() => {
      activeRuns.delete(jobId);
    });

    activeRuns.set(jobId, promise);

    return promise;
  }

  async function getSnapshot(
    jobId?: string,
  ): Promise<SupplierCategoryFetchJobSnapshot | null> {
    const current = requireDatabase();
    const [job] = jobId
      ? await current
          .select()
          .from(supplierCategoryFetchJobs)
          .where(eq(supplierCategoryFetchJobs.id, jobId))
          .limit(1)
      : await current
          .select()
          .from(supplierCategoryFetchJobs)
          .orderBy(desc(supplierCategoryFetchJobs.createdAt))
          .limit(1);

    return job ? serializeJob(current, job) : null;
  }

  async function start(
    input: SupplierCategoryFetchStartInput,
  ): Promise<{
    started: boolean;
    job: SupplierCategoryFetchJobSnapshot;
  }> {
    const current = requireDatabase();
    const result = await current.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('supplier_category_fetch_start'))`,
      );
      const [active] = await tx
        .select({ id: supplierCategoryFetchJobs.id })
        .from(supplierCategoryFetchJobs)
        .where(
          inArray(supplierCategoryFetchJobs.status, [
            "pending",
            "running",
          ]),
        )
        .orderBy(desc(supplierCategoryFetchJobs.createdAt))
        .limit(1);

      if (active) {
        return { started: false, jobId: active.id };
      }

      const targets = await listTargetItems(tx);

      if (targets.length === 0) {
        throw new HttpError(
          400,
          `No draft products without a category, with photos and a supported supplier page are ready to collect. ${unsupportedPageUrlReason()}`,
        );
      }

      const now = new Date();
      const [job] = await tx
        .insert(supplierCategoryFetchJobs)
        .values({
          createdByAdminId: input.adminId,
          provider: targets[0].providerId,
          status: "running",
          startedAt: now,
        })
        .returning({ id: supplierCategoryFetchJobs.id });
      const chunkSize = 500;

      for (
        let startIndex = 0;
        startIndex < targets.length;
        startIndex += chunkSize
      ) {
        const chunk = targets.slice(
          startIndex,
          startIndex + chunkSize,
        );

        await tx.insert(supplierCategoryFetchItems).values(
          chunk.map((item, index) => ({
            jobId: job.id,
            position: startIndex + index,
            productId: item.productId,
            sku: item.sku,
            productPageUrl: item.productPageUrl,
            status: "pending",
          })),
        );
      }

      return { started: true, jobId: job.id };
    });
    const jobId = result.jobId;

    if (result.started && overrides.autoLaunch !== false) {
      void launch(jobId).catch((error) => {
        console.error(
          "Supplier category fetch job failed:",
          error instanceof Error ? error.message : error,
        );
      });
    }

    const job = await getSnapshot(jobId);

    if (!job) {
      throw new HttpError(500, "Category fetch job was not created.");
    }

    return { started: result.started, job };
  }

  async function cancel(
    jobId: string,
  ): Promise<SupplierCategoryFetchJobSnapshot> {
    const current = requireDatabase();

    await current
      .update(supplierCategoryFetchJobs)
      .set({ cancelRequested: true, updatedAt: new Date() })
      .where(
        and(
          eq(supplierCategoryFetchJobs.id, jobId),
          inArray(supplierCategoryFetchJobs.status, [
            "pending",
            "running",
          ]),
        ),
      );
    const job = await getSnapshot(jobId);

    if (!job) {
      throw new HttpError(404, "Category fetch job not found.");
    }

    return job;
  }

  async function getResults(
    jobId: string,
  ): Promise<SupplierCategoryFetchResults> {
    const current = requireDatabase();
    const job = await getSnapshot(jobId);

    if (!job) {
      throw new HttpError(404, "Category fetch job not found.");
    }

    const categoryRows = await current
      .select({
        supplierCategory: supplierCategoryFetchItems.supplierCategory,
        value: sql<number>`count(*)`,
      })
      .from(supplierCategoryFetchItems)
      .where(
        and(
          eq(supplierCategoryFetchItems.jobId, jobId),
          eq(supplierCategoryFetchItems.status, "done"),
          isNotNull(supplierCategoryFetchItems.supplierCategory),
        ),
      )
      .groupBy(supplierCategoryFetchItems.supplierCategory)
      .orderBy(
        desc(sql`count(*)`),
        asc(supplierCategoryFetchItems.supplierCategory),
      );
    const storeCategories = await current
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
      })
      .from(categories);
    const doneItemRows = await current
      .select({
        productId: supplierCategoryFetchItems.productId,
        sku: supplierCategoryFetchItems.sku,
        name: products.name,
        supplierCategory: supplierCategoryFetchItems.supplierCategory,
        reason: supplierCategoryFetchItems.reason,
      })
      .from(supplierCategoryFetchItems)
      .leftJoin(products, eq(products.id, supplierCategoryFetchItems.productId))
      .where(
        and(
          eq(supplierCategoryFetchItems.jobId, jobId),
          eq(supplierCategoryFetchItems.status, "done"),
          isNotNull(supplierCategoryFetchItems.supplierCategory),
        ),
      )
      .orderBy(asc(supplierCategoryFetchItems.position));
    const manualRows = await current
      .select({
        productId: supplierCategoryFetchItems.productId,
        sku: supplierCategoryFetchItems.sku,
        name: products.name,
        reason: supplierCategoryFetchItems.reason,
      })
      .from(supplierCategoryFetchItems)
      .leftJoin(products, eq(products.id, supplierCategoryFetchItems.productId))
      .where(
        and(
          eq(supplierCategoryFetchItems.jobId, jobId),
          eq(supplierCategoryFetchItems.status, "manual"),
        ),
      )
      .orderBy(asc(supplierCategoryFetchItems.position));
    const failedRows = await current
      .select({
        productId: supplierCategoryFetchItems.productId,
        sku: supplierCategoryFetchItems.sku,
        productPageUrl: supplierCategoryFetchItems.productPageUrl,
        reason: supplierCategoryFetchItems.reason,
      })
      .from(supplierCategoryFetchItems)
      .where(
        and(
          eq(supplierCategoryFetchItems.jobId, jobId),
          eq(supplierCategoryFetchItems.status, "failed"),
        ),
      )
      .orderBy(asc(supplierCategoryFetchItems.position));
    const supplierRows = await current
      .selectDistinct({ supplierId: products.supplierId })
      .from(supplierCategoryFetchItems)
      .innerJoin(
        products,
        eq(products.id, supplierCategoryFetchItems.productId),
      )
      .where(eq(supplierCategoryFetchItems.jobId, jobId));
    const supplierIds = supplierRows
      .map((row) => row.supplierId)
      .filter((id): id is string => Boolean(id));
    const mappingRows =
      supplierIds.length > 0
        ? await current
            .select({
              supplierCategory:
                supplierCategoryMappings.supplierCategory,
              categoryId: supplierCategoryMappings.categoryId,
            })
            .from(supplierCategoryMappings)
            .where(
              inArray(
                supplierCategoryMappings.supplierId,
                supplierIds,
              ),
            )
            .orderBy(desc(supplierCategoryMappings.updatedAt))
        : [];
    const savedMapping: Record<string, string> = {};

    for (const row of mappingRows) {
      const key = row.supplierCategory.trim();

      if (key && row.categoryId && !savedMapping[key]) {
        savedMapping[key] = row.categoryId;
      }
    }

    const suggestedMapping: Record<string, string> = {};

    for (const row of categoryRows) {
      const key = (row.supplierCategory ?? "").trim();

      if (!key) {
        continue;
      }

      const suggested = suggestCategoryForSupplierCategory(
        key,
        storeCategories,
      );

      if (suggested) {
        suggestedMapping[key] = suggested;
      }
    }

    const categoryNameById = new Map(
      storeCategories.map((category) => [category.id, category.name]),
    );
    const nameGroups = new Map<
      string,
      { categoryId: string | null; items: SupplierCategoryNameSuggestionItem[] }
    >();
    const addNameItem = (
      item: SupplierCategoryNameSuggestionItem,
      suggestedId: string | null,
    ) => {
      const key = suggestedId ?? "__skip__";
      const group = nameGroups.get(key) ?? {
        categoryId: suggestedId,
        items: [],
      };

      group.items.push(item);
      nameGroups.set(key, group);
    };

    for (const row of doneItemRows) {
      const supplierCategory = (row.supplierCategory ?? "").trim();

      if (
        !supplierCategory ||
        !isNameBasedSupplierCategory(supplierCategory)
      ) {
        continue;
      }

      const suggestedId =
        savedMapping[supplierCategory] ??
        suggestCategoryFromProductName(
          row.name ?? "",
          storeCategories,
        );

      addNameItem(
        {
          product_id: row.productId ?? null,
          sku: row.sku,
          name: row.name ?? null,
          supplier_category: supplierCategory,
          reason: row.reason ?? null,
        },
        suggestedId,
      );
    }

    for (const row of manualRows) {
      const suggestedId = suggestCategoryFromProductName(
        row.name ?? "",
        storeCategories,
      );

      addNameItem(
        {
          product_id: row.productId ?? null,
          sku: row.sku,
          name: row.name ?? null,
          supplier_category: null,
          reason: row.reason ?? null,
        },
        suggestedId,
      );
    }

    const nameSuggestions: SupplierCategoryNameSuggestionGroup[] = [
      ...nameGroups.values(),
    ]
      .map((group) => ({
        category_id: group.categoryId,
        category_name: group.categoryId
          ? categoryNameById.get(group.categoryId) ?? null
          : null,
        count: group.items.length,
        items: group.items,
      }))
      .sort((left, right) => {
        if (left.category_id === null && right.category_id === null) {
          return 0;
        }

        if (left.category_id === null) {
          return 1;
        }

        if (right.category_id === null) {
          return -1;
        }

        return (left.category_name ?? "").localeCompare(
          right.category_name ?? "",
        );
      });

    return {
      job,
      categories: categoryRows
        .map((row) => ({
          supplier_category: row.supplierCategory ?? "",
          count: Number(row.value ?? 0),
        }))
        .filter((row) => row.supplier_category !== ""),
      manual_items: manualRows.map((row) => ({
        product_id: row.productId ?? null,
        sku: row.sku,
        name: row.name ?? null,
        reason: row.reason ?? null,
      })),
      failed_items: failedRows.map((row) => ({
        product_id: row.productId ?? null,
        sku: row.sku,
        product_page_url: row.productPageUrl ?? null,
        reason: row.reason ?? null,
      })),
      saved_mapping: savedMapping,
      suggested_mapping: suggestedMapping,
      name_suggestions: nameSuggestions,
    };
  }

  async function resumeOnStartup(): Promise<void> {
    if (!database || !repository) {
      return;
    }

    try {
      const active = await database
        .select({ id: supplierCategoryFetchJobs.id })
        .from(supplierCategoryFetchJobs)
        .where(
          inArray(supplierCategoryFetchJobs.status, [
            "pending",
            "running",
          ]),
        )
        .orderBy(asc(supplierCategoryFetchJobs.createdAt));

      if (active.length === 0) {
        return;
      }

      void (async () => {
        for (const job of active) {
          await launch(job.id);
        }
      })().catch((error) => {
        console.error(
          "Could not resume the supplier category fetch job:",
          error instanceof Error ? error.message : error,
        );
      });
    } catch (error) {
      console.error(
        "Could not find supplier category fetch jobs to resume:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  return {
    start,
    cancel,
    getSnapshot,
    getResults,
    resumeOnStartup,
  };
}

export const supplierCategoryFetchJob = createSupplierCategoryFetchJobService(db);
