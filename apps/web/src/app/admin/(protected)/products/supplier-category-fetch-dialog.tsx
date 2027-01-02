"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AdminApiError,
  adminFetch,
  type AdminCategory,
  type AdminSupplierCategoryApplyPreview,
  type AdminSupplierCategoryApplyResult,
  type AdminSupplierCategoryFetchJob,
  type AdminSupplierCategoryFetchResults,
  type AdminSupplierCategoryMapping,
  type AdminSupplierCategoryNameSuggestionGroup,
} from "@/lib/adminApi";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError) {
    return error.message;
  }

  return error instanceof Error ? error.message : fallback;
}

function plural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

function nameGroupKey(group: AdminSupplierCategoryNameSuggestionGroup): string {
  return group.category_id ?? "__skip__";
}

function CategoryOptions({ categories }: { categories: AdminCategory[] }) {
  return (
    <>
      {categories.map((category) => (
        <option key={category.id} value={category.id}>
          {category.parent_id ? `- ${category.name}` : category.name}
        </option>
      ))}
    </>
  );
}

function statusLabel(job: AdminSupplierCategoryFetchJob): string {
  switch (job.status) {
    case "pending":
    case "running":
      return "Collecting supplier categories...";
    case "completed":
      return "Category collection finished.";
    case "cancelled":
      return "Category collection cancelled.";
    case "failed":
      return "Category collection failed.";
    default:
      return `Category collection ${job.status}.`;
  }
}

export function SupplierCategoryFetchDialog({
  categories,
  onClose,
  onApplied,
}: {
  categories: AdminCategory[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const [job, setJob] = useState<AdminSupplierCategoryFetchJob | null>(
    null,
  );
  const [results, setResults] =
    useState<AdminSupplierCategoryFetchResults | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [nameMapping, setNameMapping] = useState<Record<string, string>>({});
  const [groupMapping, setGroupMapping] = useState<Record<string, string>>(
    {},
  );
  const [preview, setPreview] =
    useState<AdminSupplierCategoryApplyPreview | null>(null);
  const [applyResult, setApplyResult] =
    useState<AdminSupplierCategoryApplyResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pollTick, setPollTick] = useState(0);
  const [error, setError] = useState("");
  const inFlight = useInFlightGuard();
  const { toasts, showToast, dismissToast } = useAdminToast();

  useEffect(() => {
    let cancelled = false;

    async function loadLatest() {
      try {
        const data = await adminFetch<{
          job: AdminSupplierCategoryFetchJob | null;
        }>("/admin/products/category-fetch/latest");

        if (!cancelled) {
          setJob(data.job);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            errorMessage(
              loadError,
              "Could not load the category collection.",
            ),
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadLatest();

    return () => {
      cancelled = true;
    };
  }, []);

  const jobId = job?.id ?? null;
  const jobStatus = job?.status ?? null;

  useEffect(() => {
    if (
      !jobId ||
      (jobStatus !== "running" && jobStatus !== "pending")
    ) {
      return;
    }

    let cancelled = false;

    async function poll() {
      try {
        const data = await adminFetch<{
          job: AdminSupplierCategoryFetchJob;
        }>(`/admin/products/category-fetch/${jobId}`);

        if (!cancelled) {
          setJob(data.job);
        }
      } catch {
        if (!cancelled) {
          setPollTick((value) => value + 1);
        }
      }
    }

    const timer = window.setTimeout(() => {
      void poll();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [jobId, jobStatus, pollTick]);

  useEffect(() => {
    if (
      !jobId ||
      !jobStatus ||
      jobStatus === "running" ||
      jobStatus === "pending"
    ) {
      return;
    }

    let cancelled = false;

    async function loadResults() {
      try {
        const data = await adminFetch<AdminSupplierCategoryFetchResults>(
          `/admin/products/category-fetch/${jobId}/results`,
        );

        if (!cancelled) {
          const nameBasedCategories = new Set<string>();

          for (const group of data.name_suggestions ?? []) {
            for (const item of group.items) {
              if (item.supplier_category) {
                nameBasedCategories.add(item.supplier_category);
              }
            }
          }

          setResults(data);
          setMapping((current) => {
            const next: Record<string, string> = {};

            for (const item of data.categories) {
              const key = item.supplier_category;

              if (nameBasedCategories.has(key)) {
                next[key] = "";
                continue;
              }

              next[key] =
                data.saved_mapping?.[key] ??
                data.suggested_mapping?.[key] ??
                current[key] ??
                "";
            }

            return next;
          });
          setNameMapping(() => {
            const next: Record<string, string> = {};

            for (const group of data.name_suggestions ?? []) {
              for (const item of group.items) {
                if (!item.product_id) {
                  continue;
                }

                next[item.product_id] = group.category_id ?? "";
              }
            }

            return next;
          });
          setGroupMapping(() => {
            const next: Record<string, string> = {};

            for (const group of data.name_suggestions ?? []) {
              next[nameGroupKey(group)] = group.category_id ?? "";
            }

            return next;
          });
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            errorMessage(
              loadError,
              "Could not load the collected categories.",
            ),
          );
        }
      }
    }

    void loadResults();

    return () => {
      cancelled = true;
    };
  }, [jobId, jobStatus]);

  const running =
    job?.status === "running" || job?.status === "pending";
  const total = job?.total_items ?? 0;
  const processed = job?.processed_items ?? 0;
  const percent =
    total > 0
      ? Math.min(100, Math.round((processed / total) * 100))
      : 0;

  const mappingPayload = useMemo<AdminSupplierCategoryMapping>(() => {
    const payload: AdminSupplierCategoryMapping = {};

    for (const item of results?.categories ?? []) {
      const value = mapping[item.supplier_category]?.trim() ?? "";

      payload[item.supplier_category] = value || null;
    }

    return payload;
  }, [mapping, results]);

  const nameMappingPayload = useMemo<Record<string, string | null>>(() => {
    const payload: Record<string, string | null> = {};

    for (const group of results?.name_suggestions ?? []) {
      for (const item of group.items) {
        if (!item.product_id) {
          continue;
        }

        const value = nameMapping[item.product_id]?.trim() ?? "";

        payload[item.product_id] = value || null;
      }
    }

    return payload;
  }, [nameMapping, results]);

  const nameProductIds = useMemo(() => {
    const ids: string[] = [];

    for (const group of results?.name_suggestions ?? []) {
      for (const item of group.items) {
        if (item.product_id) {
          ids.push(item.product_id);
        }
      }
    }

    return ids;
  }, [results]);

  const nameBasedCategories = useMemo(() => {
    const names = new Set<string>();

    for (const group of results?.name_suggestions ?? []) {
      for (const item of group.items) {
        if (item.supplier_category) {
          names.add(item.supplier_category);
        }
      }
    }

    return names;
  }, [results]);

  const supplierCategoryRows = useMemo(
    () =>
      (results?.categories ?? []).filter(
        (item) => !nameBasedCategories.has(item.supplier_category),
      ),
    [nameBasedCategories, results],
  );

  async function startCollection() {
    if (starting || running) {
      return;
    }

    setStarting(true);
    setError("");
    setPreview(null);
    setApplyResult(null);
    setResults(null);

    try {
      const data = await adminFetch<{
        job: AdminSupplierCategoryFetchJob;
      }>("/admin/products/category-fetch/start", { method: "POST" });

      setJob(data.job);
      showToast("success", "Category collection started.");
    } catch (startError) {
      setError(
        errorMessage(
          startError,
          "Could not start the category collection.",
        ),
      );
    } finally {
      setStarting(false);
    }
  }

  async function cancelCollection() {
    if (!job || cancelling) {
      return;
    }

    setCancelling(true);
    setError("");

    try {
      const data = await adminFetch<{
        job: AdminSupplierCategoryFetchJob;
      }>(`/admin/products/category-fetch/${job.id}/cancel`, {
        method: "POST",
      });

      setJob(data.job);
      showToast("success", "Category collection cancellation requested.");
    } catch (cancelError) {
      setError(
        errorMessage(
          cancelError,
          "Could not cancel the category collection.",
        ),
      );
    } finally {
      setCancelling(false);
    }
  }

  async function previewChanges() {
    if (!job || previewing) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setPreviewing(true);
    setError("");
    setPreview(null);

    try {
      const data = await adminFetch<AdminSupplierCategoryApplyPreview>(
        `/admin/products/category-fetch/${job.id}/preview`,
        {
          method: "POST",
          json: {
            mapping: mappingPayload,
            product_mapping: nameMappingPayload,
          },
        },
      );

      setPreview(data);
    } catch (previewError) {
      setError(
        errorMessage(previewError, "Could not preview the category changes."),
      );
    } finally {
      inFlight.end();
      setPreviewing(false);
    }
  }

  async function applyChanges() {
    if (!job || !preview || applying) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setConfirmOpen(false);
    setApplying(true);
    setError("");

    try {
      const data = await adminFetch<AdminSupplierCategoryApplyResult>(
        `/admin/products/category-fetch/${job.id}/apply`,
        {
          method: "POST",
          json: {
            mapping: mappingPayload,
            product_mapping: nameMappingPayload,
          },
        },
      );

      setApplyResult(data);
      setPreview(null);
      showToast(
        "success",
        `Updated categories for ${plural(data.updated_count, "product")}.`,
      );
      onApplied();
    } catch (applyError) {
      setError(
        errorMessage(applyError, "Could not apply the category changes."),
      );
    } finally {
      inFlight.end();
      setApplying(false);
    }
  }

  const mappedCategoryCount = Object.values(mappingPayload).filter(
    Boolean,
  ).length;
  const mappedNameCount = nameProductIds.filter((productId) =>
    Boolean(nameMapping[productId]?.trim()),
  ).length;

  return (
    <>
      <AdminDialog
        open
        onClose={onClose}
        title="Fill categories from supplier"
        maxWidth={760}
        canClose={!applying}
        bodyClassName="max-h-[70vh] overflow-y-auto"
        footer={
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Close
          </button>
        }
      >
        <p className="text-sm leading-6 text-stone-600">
          Reads supplier product page breadcrumbs one page at a time with a
          short pause, using the existing supplier page fetch limits and host
          checks. Collects categories for draft products that have no category
          and already have photos. Store categories are suggested from
          supplier categories and product names using existing store categories
          only; saved mappings take priority. Products with only Home &gt; SKU,
          New Arrival or Specialty are grouped by suggested category. Anything
          unclear stays Skip. Review or change any group or product before
          previewing. Only drafts with no category can change; existing
          categories are never overwritten.
        </p>

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </p>
        ) : null}

        <section className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-stone-900">
                1. Collect supplier categories
              </h3>
              {loading ? (
                <p className="mt-1 text-sm text-stone-600">
                  Loading the latest collection...
                </p>
              ) : job ? (
                <div className="mt-1" aria-live="polite">
                  <p className="text-sm font-medium text-stone-900">
                    {statusLabel(job)}
                  </p>
                  <p className="mt-1 text-sm leading-6 text-stone-600">
                    {processed} of {total} pages checked. Categories found:{" "}
                    {job.done_items}. Manual: {job.manual_items}. Skipped:{" "}
                    {job.skipped_items}. Failed: {job.failed_items}.
                  </p>
                  {job.last_error ? (
                    <p role="alert" className="mt-1 text-sm text-red-700">
                      {job.last_error}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-1 text-sm text-stone-600">
                  No category collection has been run yet.
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={() => void cancelCollection()}
                  disabled={cancelling}
                  className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {cancelling ? "Cancelling..." : "Cancel"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCollection()}
                  disabled={starting || loading}
                  className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {starting
                    ? "Starting..."
                    : job
                      ? "Collect categories again"
                      : "Start collection"}
                </button>
              )}
            </div>
          </div>

          {job ? (
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-stone-200"
              role="progressbar"
              aria-label="Category collection progress"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={processed}
            >
              <div
                className="h-full bg-stone-900 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            </div>
          ) : null}
        </section>

        {results && job?.status === "completed" ? (
          <>
            <section className="mt-4">
              <h3 className="text-base font-semibold text-stone-900">
                2. Map supplier categories
              </h3>
              <p className="mt-1 text-sm leading-6 text-stone-600">
                Choose a store category for each supplier category, or leave it
                as skip.
              </p>

              {results.categories.length === 0 &&
              (results.name_suggestions ?? []).length === 0 ? (
                <p className="mt-3 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-600">
                  No supplier categories were collected.
                </p>
              ) : null}

              {supplierCategoryRows.length > 0 ? (
                <div className="mt-3 space-y-3">
                  {supplierCategoryRows.map((item) => (
                    <div
                      key={item.supplier_category}
                      className="grid gap-2 rounded-lg border border-stone-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-stone-900">
                          {item.supplier_category}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-500">
                          {plural(item.count, "product")}
                        </p>
                      </div>
                      <label className="block text-sm text-stone-800">
                        <span className="sr-only">
                          Store category for {item.supplier_category}
                        </span>
                        <select
                          value={mapping[item.supplier_category] ?? ""}
                          onChange={(event) => {
                            const value = event.target.value;

                            setMapping((current) => ({
                              ...current,
                              [item.supplier_category]: value,
                            }));
                            setPreview(null);
                            setApplyResult(null);
                          }}
                          className="min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
                        >
                          <option value="">Skip (leave empty)</option>
                          <CategoryOptions categories={categories} />
                        </select>
                      </label>
                    </div>
                  ))}
                </div>
              ) : null}

              {(results.name_suggestions ?? []).length > 0 ? (
                <div className="mt-4">
                  <h4 className="text-sm font-semibold text-stone-900">
                    Products suggested from name
                  </h4>
                  <p className="mt-1 text-xs leading-5 text-stone-600">
                    Home &gt; SKU, New Arrival and Specialty products grouped by
                    suggested store category. Change a group or a single
                    product, or leave it as Skip.
                  </p>
                  <div className="mt-3 space-y-3">
                    {(results.name_suggestions ?? []).map((group) => {
                      const key = nameGroupKey(group);
                      const selectedValue =
                        groupMapping[key] ?? group.category_id ?? "";
                      const selectedCategory = categories.find(
                        (category) => category.id === selectedValue,
                      );

                      return (
                        <div
                          key={key}
                          className="rounded-lg border border-stone-200 bg-white p-3"
                        >
                          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-medium text-stone-900">
                                {selectedValue
                                  ? selectedCategory?.name ??
                                    group.category_name ??
                                    "Suggested category"
                                  : "Skip (unclear)"}
                              </p>
                              <p className="mt-0.5 text-xs text-stone-500">
                                {plural(group.count, "product")}
                              </p>
                            </div>
                            <label className="block text-sm text-stone-800">
                              <span className="sr-only">
                                Store category for this group
                              </span>
                              <select
                                value={selectedValue}
                                onChange={(event) => {
                                  const value = event.target.value;

                                  setGroupMapping((current) => ({
                                    ...current,
                                    [key]: value,
                                  }));
                                  setNameMapping((current) => {
                                    const next = { ...current };

                                    for (const item of group.items) {
                                      if (item.product_id) {
                                        next[item.product_id] = value;
                                      }
                                    }

                                    return next;
                                  });
                                  setPreview(null);
                                  setApplyResult(null);
                                }}
                                className="min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
                              >
                                <option value="">Skip (leave empty)</option>
                                <CategoryOptions categories={categories} />
                              </select>
                            </label>
                          </div>
                          <ul className="mt-3 space-y-2">
                            {group.items.map((item) => (
                              <li
                                key={item.product_id ?? item.sku}
                                className="grid gap-2 rounded-md border border-stone-100 bg-stone-50 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center"
                              >
                                <div className="min-w-0 text-sm">
                                  <p className="break-words font-medium text-stone-900">
                                    {item.sku}
                                  </p>
                                  {item.name ? (
                                    <p className="break-words text-xs text-stone-500">
                                      {item.name}
                                    </p>
                                  ) : null}
                                  <p className="text-xs text-stone-500">
                                    {item.supplier_category
                                      ? `Supplier category: ${item.supplier_category}`
                                      : "No supplier category"}
                                    {item.reason ? ` (${item.reason})` : ""}
                                  </p>
                                </div>
                                {item.product_id ? (
                                  <label className="block text-sm text-stone-800">
                                    <span className="sr-only">
                                      Store category for {item.sku}
                                    </span>
                                    <select
                                      value={
                                        nameMapping[item.product_id] ?? ""
                                      }
                                      onChange={(event) => {
                                        const value = event.target.value;

                                        setNameMapping((current) => ({
                                          ...current,
                                          [item.product_id!]: value,
                                        }));
                                        setPreview(null);
                                        setApplyResult(null);
                                      }}
                                      className="min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
                                    >
                                      <option value="">
                                        Skip (leave empty)
                                      </option>
                                      <CategoryOptions
                                        categories={categories}
                                      />
                                    </select>
                                  </label>
                                ) : (
                                  <p className="text-xs text-stone-500">
                                    Product link missing; cannot apply.
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : results.manual_items.length > 0 ? (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                  <h4 className="text-sm font-semibold text-amber-900">
                    Needs manual choice ({results.manual_items.length})
                  </h4>
                  <p className="mt-1 text-xs leading-5 text-amber-900">
                    These products are left without a category. Pick one
                    manually on the Products page.
                  </p>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm text-amber-900">
                    {results.manual_items.map((item) => (
                      <li
                        key={`${item.product_id ?? item.sku}-${item.sku}`}
                        className="break-words"
                      >
                        <span className="font-medium">{item.sku}</span>
                        {item.name ? ` - ${item.name}` : ""}
                        {item.reason ? ` (${item.reason})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {results.failed_items.length > 0 ? (
                <div className="mt-4 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3">
                  <h4 className="text-sm font-semibold text-stone-900">
                    Pages that could not be read ({results.failed_items.length})
                  </h4>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm text-stone-700">
                    {results.failed_items.map((item) => (
                      <li
                        key={`${item.product_id ?? item.sku}-${item.sku}`}
                        className="break-words"
                      >
                        <span className="font-medium">{item.sku}</span>
                        {item.reason ? ` - ${item.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void previewChanges()}
                  disabled={
                    previewing ||
                    (mappedCategoryCount === 0 && mappedNameCount === 0)
                  }
                  className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {previewing ? "Checking..." : "Preview changes"}
                </button>
                <p className="text-xs text-stone-500">
                  {mappedCategoryCount} of {results.categories.length} supplier
                  categories mapped.
                  {nameProductIds.length > 0
                    ? ` ${mappedNameCount} of ${nameProductIds.length} products mapped by name.`
                    : ""}
                </p>
              </div>
            </section>

            {preview ? (
              <section className="mt-4 rounded-xl border border-stone-200 bg-white p-4">
                <h3 className="text-base font-semibold text-stone-900">
                  3. Preview and apply
                </h3>
                {preview.updates.length === 0 ? (
                  <p className="mt-2 text-sm text-stone-600">
                    No draft products without a category will change with this
                    mapping.
                  </p>
                ) : (
                  <>
                    <p className="mt-2 text-sm leading-6 text-stone-600">
                      This will set categories for{" "}
                      <strong>
                        {plural(preview.total_products, "product")}
                      </strong>
                      . Only drafts with no category are changed.
                    </p>
                    <ul className="mt-3 space-y-2 text-sm">
                      {preview.updates.map((update) => (
                        <li
                          key={`${update.supplier_category}-${update.category_id}`}
                          className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-stone-200 px-3 py-2"
                        >
                          <span className="break-words text-stone-700">
                            {update.supplier_category}
                          </span>
                          <span className="break-words font-medium text-stone-900">
                            {update.category_name} (
                            {plural(update.count, "product")})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {preview.skipped_ineligible_items > 0 ? (
                  <p className="mt-2 text-xs leading-5 text-stone-500">
                    {plural(
                      preview.skipped_ineligible_items,
                      "product",
                    )}{" "}
                    skipped because they are no longer drafts without a
                    category.
                  </p>
                ) : null}
                {preview.manual_count > 0 ? (
                  <p className="mt-1 text-xs leading-5 text-stone-500">
                    {plural(preview.manual_count, "product")} left empty for
                    manual choice.
                  </p>
                ) : null}
                {preview.unmapped_products > 0 ? (
                  <p className="mt-1 text-xs leading-5 text-stone-500">
                    {plural(preview.unmapped_products, "product")} skipped
                    because their supplier category is not mapped.
                  </p>
                ) : null}
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(true)}
                    disabled={
                      applying || preview.total_products === 0
                    }
                    className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {applying ? "Applying..." : "Apply category changes"}
                  </button>
                </div>
              </section>
            ) : null}

            {applyResult ? (
              <div
                role="status"
                className="mt-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900"
              >
                <p className="font-medium">
                  Updated categories for{" "}
                  {plural(applyResult.updated_count, "product")}.
                </p>
                {applyResult.skipped_ineligible_items > 0 ? (
                  <p className="mt-1">
                    Skipped {plural(applyResult.skipped_ineligible_items, "product")}{" "}
                    that were no longer drafts without a category.
                  </p>
                ) : null}
                {applyResult.manual_count > 0 ? (
                  <p className="mt-1">
                    {plural(applyResult.manual_count, "product")} left empty for
                    manual choice.
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </AdminDialog>

      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <ConfirmDialog
        open={confirmOpen && preview !== null}
        title={`Apply categories to ${plural(
          preview?.total_products ?? 0,
          "product",
        )}?`}
        description={`This sets categories for ${
          preview?.total_products ?? 0
        } draft product${
          preview?.total_products === 1 ? "" : "s"
        } with no category. Existing categories, active products and archived products are not changed.`}
        confirmLabel="Apply categories"
        confirmTone="primary"
        busy={applying}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void applyChanges()}
      />
    </>
  );
}
