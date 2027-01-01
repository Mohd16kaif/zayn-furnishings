import {
  PHOTO_FETCH_PAUSE_MAX_MS,
  PHOTO_FETCH_PAUSE_MIN_MS,
  waitDuringPause,
  type PhotoFetchPageResult,
} from "./supplierPhotoFetch";
import {
  checkSupplierPageModel,
  normalizeModel,
  resolveProviderForPageUrl,
  unsupportedPageUrlReason,
  type ParsedSupplierPage,
} from "./supplierPhotoProviders";

export type SupplierCategoryReading =
  | { status: "category"; category: string }
  | { status: "manual"; reason: string }
  | { status: "failed"; reason: string };

export function readSupplierCategoryFromPage(
  page: ParsedSupplierPage,
  sku: string,
): SupplierCategoryReading {
  const modelCheck = checkSupplierPageModel(page, sku);

  if (!modelCheck.ok) {
    return { status: "failed", reason: modelCheck.reason };
  }

  const trail = (
    page.breadcrumbTrail?.length
      ? page.breadcrumbTrail
      : page.breadcrumbLines ?? []
  )
    .map((part) => String(part ?? "").trim())
    .filter(Boolean);

  if (trail.length === 0) {
    return {
      status: "manual",
      reason: "No breadcrumb was found; choose a category manually.",
    };
  }

  const target = normalizeModel(sku);

  if (normalizeModel(trail[trail.length - 1]) !== target) {
    return {
      status: "manual",
      reason:
        "The breadcrumb does not end with this SKU; choose a category manually.",
    };
  }

  const parts = trail
    .slice(0, -1)
    .filter((part, index) => !(index === 0 && /^home$/i.test(part)));

  if (parts.length === 0) {
    return {
      status: "manual",
      reason:
        "The breadcrumb is only Home > SKU; choose a category manually.",
    };
  }

  return {
    status: "category",
    category: parts.join(" > ").slice(0, 300),
  };
}

export type CategoryFetchJobRow = {
  id: string;
  cancelRequested: boolean;
  status: string;
};

export type CategoryFetchItemRow = {
  id: string;
  jobId: string;
  position: number;
  productId: string | null;
  sku: string;
  productPageUrl: string | null;
};

export type CategoryFetchItemStatus =
  | "pending"
  | "processing"
  | "done"
  | "manual"
  | "skipped"
  | "failed";

export type CategoryFetchItemOutcome = {
  status: "done" | "manual" | "failed";
  supplierCategory: string | null;
  reason: string | null;
};

export type CategoryFetchRepository = {
  getJob(jobId: string): Promise<CategoryFetchJobRow | null>;
  recoverProcessingItems(jobId: string): Promise<void>;
  claimNextItem(jobId: string): Promise<CategoryFetchItemRow | null>;
  hasPendingItems(jobId: string): Promise<boolean>;
  isCancelRequested(jobId: string): Promise<boolean>;
  updateItemResult(input: {
    itemId: string;
    status: CategoryFetchItemOutcome["status"];
    supplierCategory: string | null;
    reason: string | null;
  }): Promise<void>;
  skipRemainingItems(jobId: string, reason: string): Promise<void>;
  finishJob(
    jobId: string,
    status: "completed" | "cancelled" | "failed",
    lastError: string | null,
  ): Promise<void>;
};

export type CategoryFetchRunnerDeps = {
  repository: CategoryFetchRepository;
  fetchPage: (
    url: string,
    provider: NonNullable<ReturnType<typeof resolveProviderForPageUrl>>,
  ) => Promise<PhotoFetchPageResult>;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  logger?: (line: string) => void;
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}

function failed(reason: string): CategoryFetchItemOutcome {
  return { status: "failed", supplierCategory: null, reason };
}

async function processCategoryFetchItem(
  item: CategoryFetchItemRow,
  deps: CategoryFetchRunnerDeps,
): Promise<CategoryFetchItemOutcome> {
  const pageUrl = (item.productPageUrl ?? "").trim();

  if (!pageUrl) {
    return failed("No product page URL.");
  }

  const provider = resolveProviderForPageUrl(pageUrl);

  if (!provider) {
    return failed(unsupportedPageUrlReason());
  }

  let page: PhotoFetchPageResult;

  try {
    page = await deps.fetchPage(pageUrl, provider);
  } catch (error) {
    return failed(errorMessage(error));
  }

  const parsed = provider.parseProductPage(page.html, page.finalUrl);

  if (parsed.blockedReason) {
    return failed(parsed.blockedReason);
  }

  const reading = readSupplierCategoryFromPage(parsed, item.sku);

  if (reading.status === "category") {
    return {
      status: "done",
      supplierCategory: reading.category,
      reason: null,
    };
  }

  if (reading.status === "manual") {
    return {
      status: "manual",
      supplierCategory: null,
      reason: reading.reason,
    };
  }

  return failed(reading.reason);
}

export type CategoryFetchRunSummary = {
  status: "completed" | "cancelled" | "failed";
  processed: number;
  done: number;
  manual: number;
  skipped: number;
  failed: number;
};

export async function runSupplierCategoryFetchJob(
  jobId: string,
  deps: CategoryFetchRunnerDeps,
): Promise<CategoryFetchRunSummary | null> {
  const logger = deps.logger ?? (() => undefined);
  const job = await deps.repository.getJob(jobId);

  if (!job) {
    return null;
  }

  const summary: CategoryFetchRunSummary = {
    status: "completed",
    processed: 0,
    done: 0,
    manual: 0,
    skipped: 0,
    failed: 0,
  };
  const finish = async (
    status: CategoryFetchRunSummary["status"],
    lastError: string | null,
  ): Promise<CategoryFetchRunSummary> => {
    summary.status = status;
    await deps.repository.finishJob(jobId, status, lastError);
    return summary;
  };

  try {
    await deps.repository.recoverProcessingItems(jobId);

    if (await deps.repository.isCancelRequested(jobId)) {
      await deps.repository.skipRemainingItems(jobId, "Cancelled");
      return finish("cancelled", null);
    }

    while (true) {
      if (await deps.repository.isCancelRequested(jobId)) {
        await deps.repository.skipRemainingItems(jobId, "Cancelled");
        return finish("cancelled", null);
      }

      const item = await deps.repository.claimNextItem(jobId);

      if (!item) {
        break;
      }

      let outcome: CategoryFetchItemOutcome;

      try {
        outcome = await processCategoryFetchItem(item, deps);
      } catch (error) {
        outcome = failed(`Unexpected error: ${errorMessage(error)}`);
      }

      await deps.repository.updateItemResult({
        itemId: item.id,
        status: outcome.status,
        supplierCategory: outcome.supplierCategory,
        reason: outcome.reason,
      });
      summary.processed += 1;
      summary[outcome.status] += 1;
      logger(
        `[${item.position + 1}] ${item.sku}: ${outcome.status}${
          outcome.supplierCategory
            ? ` - ${outcome.supplierCategory}`
            : outcome.reason
              ? ` - ${outcome.reason}`
              : ""
        }`,
      );

      if (await deps.repository.isCancelRequested(jobId)) {
        await deps.repository.skipRemainingItems(jobId, "Cancelled");
        return finish("cancelled", null);
      }

      if (await deps.repository.hasPendingItems(jobId)) {
        const pauseMs =
          PHOTO_FETCH_PAUSE_MIN_MS +
          Math.floor(
            deps.random() *
              (PHOTO_FETCH_PAUSE_MAX_MS - PHOTO_FETCH_PAUSE_MIN_MS + 1),
          );
        const cancelled = await waitDuringPause(
          pauseMs,
          deps.sleep,
          () => deps.repository.isCancelRequested(jobId),
        );

        if (cancelled) {
          await deps.repository.skipRemainingItems(jobId, "Cancelled");
          return finish("cancelled", null);
        }
      }
    }

    return finish("completed", null);
  } catch (error) {
    const message = errorMessage(error);

    logger(`Job failed: ${message}`);

    try {
      return await finish("failed", message);
    } catch {
      return { ...summary, status: "failed" };
    }
  }
}
