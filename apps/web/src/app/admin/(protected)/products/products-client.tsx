"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BULK_PUBLISH_CONFIRM_THRESHOLD,
  BULK_PUBLISH_CONFIRM_WORD,
} from "@zayn/shared";
import {
  adminFetch,
  AdminApiError,
  type AdminCategory,
  type AdminFilterDeleteResult,
  type AdminFilterPublishResult,
  type AdminMe,
  type AdminProduct,
  type AdminProductFilterSummary,
  type AdminSupplier,
  type ProductListResponse,
} from "@/lib/adminApi";
import {
  buildProductFilterPayload,
  describeProductFilter,
  formatDeleteResultSummary,
  formatPublishResultSummary,
  productFilterToSearchParams,
} from "@/lib/productFilterSummary";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";
import { formatCents } from "@/lib/money";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminRowActions,
  adminRowActionButtonClass,
  adminRowActionDangerClass,
  adminRowActionDisabledClass,
} from "@/components/admin/admin-row-actions";
import { AdminToast, useAdminToast } from "@/components/admin/admin-toast";
import { AdminTableSkeleton } from "@/components/admin/admin-list-skeleton";
import { SkeletonRegion } from "@/components/design/skeleton";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { applyItemPatch, restoreItemSnapshot } from "@/lib/optimistic";
import { UNDO_TOAST_DURATION_MS } from "@/lib/toastTiming";
import { PriceChangePanel } from "./price-change-panel";
import { PublishAllDialog } from "./publish-all-dialog";
import { PhotosPanel } from "./photos-panel";
import { SupplierDeleteDialog } from "./supplier-delete-dialog";
import { BulkCategoryDialog } from "./bulk-category-dialog";
import { DeleteDraftsDialog } from "./delete-drafts-dialog";
import { SupplierCategoryFetchDialog } from "./supplier-category-fetch-dialog";
import { ProductNameCleanupDialog } from "./product-name-cleanup-dialog";

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10";

const PAGE_SIZE = 20;

function statusBadge(status: AdminProduct["status"]) {
  if (status === "active") {
    return "bg-green-100 text-green-800";
  }

  if (status === "archived") {
    return "bg-stone-200 text-stone-700";
  }

  return "bg-amber-100 text-amber-800";
}

function statusLabel(status: AdminProduct["status"]) {
  if (status === "active") {
    return "Active";
  }

  if (status === "archived") {
    return "Archived";
  }

  return "Draft";
}

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
      <p className="break-words text-xs font-medium uppercase tracking-wide text-stone-500">
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold text-stone-900">{value}</p>
    </div>
  );
}

export function ProductsClient() {
  const [items, setItems] = useState<AdminProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [status, setStatus] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [priceNeeded, setPriceNeeded] = useState(false);
  const [noPhoto, setNoPhoto] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [urlReady, setUrlReady] = useState(false);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmProduct, setConfirmProduct] =
    useState<AdminProduct | null>(null);
  const [role, setRole] = useState<AdminMe["role"] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [pricePanelOpen, setPricePanelOpen] = useState(false);
  const [publishPanelOpen, setPublishPanelOpen] = useState(false);
  const [supplierDeleteOpen, setSupplierDeleteOpen] = useState(false);
  const [bulkCategoryOpen, setBulkCategoryOpen] = useState(false);
  const [filterSummary, setFilterSummary] =
    useState<AdminProductFilterSummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [actionResult, setActionResult] = useState("");
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [deleteDraftsOpen, setDeleteDraftsOpen] = useState(false);
  const [categoryFetchOpen, setCategoryFetchOpen] = useState(false);
  const [nameCleanupOpen, setNameCleanupOpen] = useState(false);
  const inFlight = useInFlightGuard();
  const { toasts, showToast, dismissToast } = useAdminToast();

  useEffect(() => {
    let cancelled = false;

    async function loadRole() {
      try {
        const me = await adminFetch<AdminMe>("/admin/me");

        if (!cancelled) {
          setRole(me.role);
        }
      } catch {
        // Owner-only tools stay hidden if the role cannot be loaded.
      }
    }

    void loadRole();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSelectedIds(new Set());
      setActionResult("");
    }, 0);

    return () => window.clearTimeout(timer);
  }, [
    search,
    categoryId,
    supplierId,
    status,
    lowStock,
    priceNeeded,
    noPhoto,
    photoFailed,
    page,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);

      if (params.get("low_stock") === "true") {
        setLowStock(true);
      }

      if (params.get("price_needed") === "true") {
        setPriceNeeded(true);
      }

      if (params.get("no_photo") === "true") {
        setNoPhoto(true);
      }

      if (params.get("photo_failed") === "true") {
        setPhotoFailed(true);
      }

      const statusParam = params.get("status");

      if (
        statusParam === "active" ||
        statusParam === "draft" ||
        statusParam === "archived"
      ) {
        setStatus(statusParam);
      }

      const searchParam = params.get("search");

      if (searchParam) {
        setSearchInput(searchParam);
        setSearch(searchParam);
      }

      setUrlReady(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadCategories() {
      try {
        const data = await adminFetch<AdminCategory[]>("/admin/categories");
        if (!cancelled) {
          setCategories(data);
        }
      } catch {
        // The filter simply stays empty if categories cannot be loaded.
      }
    }

    void loadCategories();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadSuppliers() {
      try {
        const data = await adminFetch<AdminSupplier[]>("/admin/suppliers");
        if (!cancelled) {
          setSuppliers(data);
        }
      } catch {
        // The filter simply stays empty if suppliers cannot be loaded.
      }
    }

    void loadSuppliers();

    return () => {
      cancelled = true;
    };
  }, []);

  const filterPayload = useMemo(
    () =>
      buildProductFilterPayload({
        search,
        categoryId,
        supplierId,
        status,
        lowStock,
        priceNeeded,
        noPhoto,
        photoFailed,
      }),
    [
      search,
      categoryId,
      supplierId,
      status,
      lowStock,
      priceNeeded,
      noPhoto,
      photoFailed,
    ],
  );

  const loadSummary = useCallback(async () => {
    try {
      const params = productFilterToSearchParams(filterPayload);
      const query = params.toString();
      const data = await adminFetch<AdminProductFilterSummary>(
        query
          ? `/admin/products/filter-summary?${query}`
          : "/admin/products/filter-summary",
      );
      setFilterSummary(data);
      setSummaryError("");
    } catch (loadFailure) {
      setSummaryError(
        loadFailure instanceof Error
          ? loadFailure.message
          : "Unable to load product counts.",
      );
    }
  }, [filterPayload]);

  const loadProducts = useCallback(async () => {
    setLoadStatus("loading");
    setError("");

    const params = new URLSearchParams({
      page: String(page),
      page_size: String(PAGE_SIZE),
    });

    if (search) {
      params.set("search", search);
    }
    if (categoryId) {
      params.set("category_id", categoryId);
    }
    if (supplierId) {
      params.set("supplier_id", supplierId);
    }
    if (status) {
      params.set("status", status);
    }
    if (lowStock) {
      params.set("low_stock", "true");
    }
    if (priceNeeded) {
      params.set("price_needed", "true");
    }
    if (noPhoto) {
      params.set("no_photo", "true");
    }
    if (photoFailed) {
      params.set("photo_failed", "true");
    }

    try {
      const data = await adminFetch<ProductListResponse>(
        `/admin/products?${params.toString()}`,
      );
      setItems(data.items);
      setTotal(data.total);
      setLoadStatus("ready");
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load products.",
      );
      setLoadStatus("error");
    }
  }, [
    page,
    search,
    categoryId,
    supplierId,
    status,
    lowStock,
    priceNeeded,
    noPhoto,
    photoFailed,
  ]);

  const refreshAll = useCallback(() => {
    void loadProducts();
    void loadSummary();
  }, [loadProducts, loadSummary]);

  useEffect(() => {
    if (!urlReady) {
      return;
    }

    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();
      if (!cancelled) {
        await loadProducts();
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [loadProducts, urlReady]);

  useEffect(() => {
    if (!urlReady) {
      return;
    }

    let cancelled = false;

    async function loadInitialSummary() {
      await Promise.resolve();
      if (!cancelled) {
        await loadSummary();
      }
    }

    void loadInitialSummary();

    return () => {
      cancelled = true;
    };
  }, [loadSummary, urlReady]);

  const categoryOptions = useMemo(() => {
    const topLevel = categories
      .filter((item) => !item.parent_id)
      .sort(
        (a, b) =>
          a.sort_order - b.sort_order || a.name.localeCompare(b.name),
      );
    const options: AdminCategory[] = [];

    for (const parent of topLevel) {
      options.push(parent);
      const children = categories
        .filter((item) => item.parent_id === parent.id)
        .sort(
          (a, b) =>
            a.sort_order - b.sort_order || a.name.localeCompare(b.name),
        );
      options.push(...children);
    }

    return options;
  }, [categories]);

  const filterDescription = useMemo(
    () =>
      describeProductFilter(filterPayload, {
        categoryName:
          categoryOptions.find((category) => category.id === categoryId)
            ?.name ?? null,
        supplierName:
          suppliers.find((supplier) => supplier.id === supplierId)?.name ??
          null,
      }),
    [filterPayload, categoryOptions, categoryId, suppliers, supplierId],
  );
  const liveCounts = filterSummary?.live_on_website ?? null;
  const currentCounts = filterSummary?.current_filter ?? null;
  const readyCount = currentCounts?.ready_to_publish ?? 0;
  const deletableDraftCount = currentCounts?.deletable_drafts ?? 0;

  async function publishReadyProducts() {
    if (!inFlight.begin()) {
      return;
    }

    setPublishConfirmOpen(false);
    setPublishBusy(true);
    setActionResult("");

    try {
      const result = await adminFetch<AdminFilterPublishResult>(
        "/admin/products/filter-publish",
        {
          method: "POST",
          json: {
            filter: filterPayload,
            ...(readyCount > BULK_PUBLISH_CONFIRM_THRESHOLD
              ? { confirmation: BULK_PUBLISH_CONFIRM_WORD }
              : {}),
          },
        },
      );
      const message = formatPublishResultSummary(result);

      setActionResult(message);
      showToast("success", message);
      await revalidateStorefront().catch(() => undefined);
      await Promise.all([loadProducts(), loadSummary()]);
    } catch (publishError) {
      showToast(
        "error",
        `Could not publish products: ${
          publishError instanceof Error
            ? publishError.message
            : "please try again."
        }`,
      );
      await loadSummary();
    } finally {
      inFlight.end();
      setPublishBusy(false);
    }
  }

  function handleDraftsDeleted(result: AdminFilterDeleteResult) {
    const message = formatDeleteResultSummary(result);

    setDeleteDraftsOpen(false);
    setActionResult(message);
    showToast("success", message);
    refreshAll();
  }

  async function duplicateProduct(product: AdminProduct) {
    if (!inFlight.begin()) {
      return;
    }

    setBusyId(product.id);

    try {
      await adminFetch(`/admin/products/${product.id}/duplicate`, {
        method: "POST",
      });
      await Promise.all([loadProducts(), loadSummary()]);
      showToast(
        "success",
        `Created a draft copy of "${product.name}".`,
      );
    } catch (duplicateError) {
      showToast(
        "error",
        `Could not duplicate the product: ${
          duplicateError instanceof Error
            ? duplicateError.message
            : "please try again."
        }`,
      );
    } finally {
      inFlight.end();
      setBusyId(null);
    }
  }

  async function deleteProduct(product: AdminProduct) {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmProduct(null);
    setBusyId(product.id);

    try {
      await adminFetch(`/admin/products/${product.id}`, {
        method: "DELETE",
      });
      await Promise.all([loadProducts(), loadSummary()]);
      showToast("success", "Product deleted.");
    } catch (deleteError) {
      showToast(
        "error",
        `Could not delete the product: ${
          deleteError instanceof AdminApiError
            ? deleteError.message
            : "please try again."
        }`,
      );
    } finally {
      inFlight.end();
      setBusyId(null);
    }
  }

  async function setProductStatus(
    product: AdminProduct,
    nextStatus: "active" | "draft",
  ) {
    if (product.status === nextStatus) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    const previous = product;
    setBusyId(product.id);
    setItems((previousItems) =>
      applyItemPatch(previousItems, product.id, { status: nextStatus }),
    );

    try {
      const updated = await adminFetch<AdminProduct>(
        `/admin/products/${product.id}`,
        { method: "PATCH", json: { status: nextStatus } },
      );

      setItems((previousItems) =>
        applyItemPatch(previousItems, product.id, updated),
      );
      void loadSummary();
      await revalidateStorefront().catch(() => undefined);
      showToast(
        "success",
        nextStatus === "active"
          ? "Product published."
          : "Product moved to draft.",
        {
          action: {
            label: "Undo",
            onClick: () =>
              setProductStatus(
                updated,
                previous.status as "active" | "draft",
              ),
          },
          durationMs: UNDO_TOAST_DURATION_MS,
        },
      );
    } catch (statusError) {
      setItems((previousItems) =>
        restoreItemSnapshot(previousItems, previous),
      );
      showToast(
        "error",
        statusError instanceof Error
          ? statusError.message
          : "Unable to update the product.",
      );
    } finally {
      inFlight.end();
      setBusyId(null);
    }
  }

  function toggleProductStatus(product: AdminProduct) {
    void setProductStatus(
      product,
      product.status === "active" ? "draft" : "active",
    );
  }

  async function setProductMadeToOrder(
    product: AdminProduct,
    madeToOrder: boolean,
  ) {
    if (product.made_to_order === madeToOrder) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setBusyId(product.id);

    try {
      const updated = await adminFetch<AdminProduct>(
        `/admin/products/${product.id}`,
        { method: "PATCH", json: { made_to_order: madeToOrder } },
      );

      setItems((previousItems) =>
        applyItemPatch(previousItems, product.id, updated),
      );
      await revalidateStorefront().catch(() => undefined);
      showToast(
        "success",
        madeToOrder
          ? "Product is now made to order."
          : "Product now uses tracked stock.",
      );
    } catch (makeToOrderError) {
      showToast(
        "error",
        makeToOrderError instanceof Error
          ? makeToOrderError.message
          : "Unable to update the product.",
      );
    } finally {
      inFlight.end();
      setBusyId(null);
    }
  }

  function resetFilters() {
    setSearchInput("");
    setSearch("");
    setCategoryId("");
    setSupplierId("");
    setStatus("");
    setLowStock(false);
    setPriceNeeded(false);
    setNoPhoto(false);
    setPhotoFailed(false);
    setPage(1);
  }

  function toggleSelected(productId: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (checked) {
        next.add(productId);
      } else {
        next.delete(productId);
      }

      return next;
    });
  }

  const start = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(page * PAGE_SIZE, total);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allPageSelected =
    items.length > 0 && items.every((item) => selectedIds.has(item.id));
  const canBulkCategory =
    selectedIds.size > 0 || Boolean(search.trim() || supplierId);

  return (
    <div>
      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
            Catalog
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Products
          </h1>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Search, filter, and manage everything you sell. Prices are shown in
            US dollars.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {role === "owner" ? (
            <>
              <Link
                href="/admin/products/import"
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
              >
                Import products
              </Link>
              <button
                type="button"
                onClick={() => setPricePanelOpen(true)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
              >
                Change prices
              </button>
              <button
                type="button"
                onClick={() => setPublishPanelOpen(true)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
              >
                Publish all ready products
              </button>
              <button
                type="button"
                onClick={() => setCategoryFetchOpen(true)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
              >
                Fill categories from supplier
              </button>
              <button
                type="button"
                onClick={() => setNameCleanupOpen(true)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
              >
                Clean product names
              </button>
              <button
                type="button"
                onClick={() => setSupplierDeleteOpen(true)}
                className="rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
              >
                Delete by supplier
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => setBulkCategoryOpen(true)}
            disabled={!canBulkCategory}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Set category
          </button>
          <Link
            href="/admin/products/bulk-photos"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Bulk photo upload
          </Link>
          <Link
            href="/admin/products/missing-photos"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Missing photos
          </Link>
          <Link
            href="/admin/products/new"
            className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
          >
            Add product
          </Link>
        </div>
      </div>

      {role === "owner" ? (
        <PhotosPanel onChanged={refreshAll} liveCounts={liveCounts} />
      ) : null}

      <div className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="space-y-4">
          <div>
            <label
              htmlFor="product-search"
              className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500"
            >
              Search
            </label>
            <input
              id="product-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Name or SKU"
              className={`${inputClass} min-h-11 w-full`}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="min-w-0">
              <label
                htmlFor="product-category-filter"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500"
              >
                Category
              </label>
              <select
                id="product-category-filter"
                value={categoryId}
                onChange={(event) => {
                  setCategoryId(event.target.value);
                  setPage(1);
                }}
                className={`${inputClass} min-h-11 w-full min-w-0`}
              >
                <option value="">All categories</option>
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.parent_id ? `— ${category.name}` : category.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="product-supplier-filter"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500"
              >
                Supplier
              </label>
              <select
                id="product-supplier-filter"
                value={supplierId}
                onChange={(event) => {
                  setSupplierId(event.target.value);
                  setPage(1);
                }}
                className={`${inputClass} min-h-11 w-full min-w-0`}
              >
                <option value="">All suppliers</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="product-status-filter"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500"
              >
                Status
              </label>
              <select
                id="product-status-filter"
                value={priceNeeded ? "price_needed" : status}
                onChange={(event) => {
                  const next = event.target.value;

                  if (next === "price_needed") {
                    setPriceNeeded(true);
                    setStatus("");
                  } else {
                    setPriceNeeded(false);
                    setStatus(next);
                  }

                  setPage(1);
                }}
                className={`${inputClass} min-h-11 w-full min-w-0`}
              >
                <option value="">All statuses</option>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="price_needed">Price needed</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={lowStock}
                  onChange={(event) => {
                    setLowStock(event.target.checked);
                    setPage(1);
                  }}
                  className="peer sr-only"
                />
                <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 bg-white px-4 text-sm font-medium text-stone-700 transition hover:bg-stone-100 peer-checked:border-stone-900 peer-checked:bg-stone-900 peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900">
                  <span
                    aria-hidden="true"
                    className={`text-xs leading-none ${lowStock ? "opacity-100" : "opacity-0"}`}
                  >
                    ✓
                  </span>
                  Low stock only
                </span>
              </label>
              <label className="inline-flex cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={noPhoto}
                  onChange={(event) => {
                    setNoPhoto(event.target.checked);
                    setPage(1);
                  }}
                  className="peer sr-only"
                />
                <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 bg-white px-4 text-sm font-medium text-stone-700 transition hover:bg-stone-100 peer-checked:border-stone-900 peer-checked:bg-stone-900 peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900">
                  <span
                    aria-hidden="true"
                    className={`text-xs leading-none ${noPhoto ? "opacity-100" : "opacity-0"}`}
                  >
                    ✓
                  </span>
                  No photo
                </span>
              </label>
              <label className="inline-flex cursor-pointer items-center">
                <input
                  type="checkbox"
                  checked={photoFailed}
                  onChange={(event) => {
                    setPhotoFailed(event.target.checked);
                    setPage(1);
                  }}
                  className="peer sr-only"
                />
                <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 bg-white px-4 text-sm font-medium text-stone-700 transition hover:bg-stone-100 peer-checked:border-stone-900 peer-checked:bg-stone-900 peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900">
                  <span
                    aria-hidden="true"
                    className={`text-xs leading-none ${photoFailed ? "opacity-100" : "opacity-0"}`}
                  >
                    ✓
                  </span>
                  Photo failed
                </span>
              </label>
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-stone-300 px-4 text-sm font-medium text-stone-700 hover:bg-stone-100 sm:w-auto"
            >
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-stone-900">
              Your current filter
            </h2>
            <p className="mt-1 text-sm leading-6 text-stone-600">
              Counts every product that matches the current search, category,
              supplier, status, and chips.
            </p>
          </div>
          {role === "owner" ? (
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button
                type="button"
                onClick={() => setPublishConfirmOpen(true)}
                disabled={readyCount === 0 || publishBusy}
                className="min-h-11 flex-1 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
              >
                {publishBusy
                  ? "Publishing..."
                  : `Publish ready (${readyCount})`}
              </button>
              <button
                type="button"
                onClick={() => setDeleteDraftsOpen(true)}
                disabled={deletableDraftCount === 0}
                className="min-h-11 flex-1 rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
              >
                {`Delete drafts (${deletableDraftCount})`}
              </button>
            </div>
          ) : null}
        </div>

        {summaryError ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {summaryError}
          </p>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
          <SummaryStat label="Total" value={currentCounts?.total ?? 0} />
          <SummaryStat label="Live" value={currentCounts?.live ?? 0} />
          <SummaryStat label="Drafts" value={currentCounts?.drafts ?? 0} />
          <SummaryStat
            label="With photos"
            value={currentCounts?.with_photos ?? 0}
          />
          <SummaryStat label="No photo" value={currentCounts?.no_photo ?? 0} />
          <SummaryStat
            label="Ready to publish"
            value={currentCounts?.ready_to_publish ?? 0}
          />
          <SummaryStat
            label="Not ready"
            value={currentCounts?.not_ready ?? 0}
          />
        </div>

        {currentCounts ? (
          <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
            <p className="font-medium text-stone-900">
              Not ready reasons (drafts)
            </p>
            <p className="mt-1 break-words">
              Missing price: {currentCounts.missing_price} · Price not above
              cost: {currentCounts.price_not_above_cost} · No photo:{" "}
              {currentCounts.missing_image} · No category:{" "}
              {currentCounts.missing_category} · Missing name or SKU:{" "}
              {currentCounts.missing_name_sku}
            </p>
          </div>
        ) : null}

        {currentCounts && currentCounts.drafts_in_orders > 0 ? (
          <p className="mt-2 text-xs leading-5 text-stone-500">
            {currentCounts.drafts_in_orders} matching draft
            {currentCounts.drafts_in_orders === 1 ? "" : "s"} appear in orders
            and would be kept if drafts are deleted.
          </p>
        ) : null}

        {actionResult ? (
          <p
            role="status"
            className="mt-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900"
          >
            {actionResult}
          </p>
        ) : null}
      </div>

      {loadStatus === "ready" && selectedIds.size > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
          <span>{selectedIds.size} selected</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setBulkCategoryOpen(true)}
              className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
            >
              Set category
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Clear selection
            </button>
          </div>
        </div>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
        {loadStatus === "loading" ? (
          <SkeletonRegion active label="Loading products">
            <AdminTableSkeleton
              columns={6}
              minWidth={640}
              mediaColumn
            />
          </SkeletonRegion>
        ) : null}

        {loadStatus === "error" ? (
          <div className="px-4 py-10 text-center">
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
            <button
              type="button"
              onClick={() => void loadProducts()}
              className="mt-4 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Try again
            </button>
          </div>
        ) : null}

        {loadStatus === "ready" && items.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-stone-500">
            No products match these filters.
          </p>
        ) : null}

        {loadStatus === "ready" && items.length > 0 ? (
          <div className="zf-admin-table-wrap overflow-x-auto">
            <table className="zf-admin-table w-full table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[44px]" />
                <col className="w-[24%]" />
                <col className="w-[12%]" />
                <col className="w-[13%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
                <col className="w-[27%]" />
              </colgroup>
              <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-3 py-3 font-medium">
                    <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={(event) =>
                          setSelectedIds(
                            event.target.checked
                              ? new Set(items.map((item) => item.id))
                              : new Set(),
                          )
                        }
                        aria-label="Select all products on this page"
                        className="h-5 w-5 rounded border-stone-300"
                      />
                    </label>
                  </th>
                  <th className="px-3 py-3 font-medium">Product</th>
                  <th className="px-3 py-3 font-medium">Price</th>
                  <th className="px-3 py-3 font-medium">Stock</th>
                  <th className="px-3 py-3 font-medium">Made to order</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((product) => {
                  const isSoldOut =
                    !product.made_to_order && product.stock_qty === 0;
                  const isLow =
                    !product.made_to_order &&
                    product.stock_qty <= product.low_stock_threshold;

                  return (
                    <tr
                      key={product.id}
                      className="border-t border-stone-100 align-top"
                    >
                      <td className="px-3 py-3" data-label="">
                        <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(product.id)}
                            onChange={(event) =>
                              toggleSelected(
                                product.id,
                                event.target.checked,
                              )
                            }
                            aria-label={`Select ${product.name}`}
                            className="h-5 w-5 rounded border-stone-300"
                          />
                        </label>
                      </td>
                      <td className="px-3 py-3" data-label="Product">
                        <div className="flex items-start gap-3">
                          {product.primary_image_url ? (
                            <Image
                              src={resolveMediaImageSrc(product.primary_image_url) ?? product.primary_image_url}
                              alt={product.name}
                              width={48}
                              height={48}
                              className="h-12 w-12 shrink-0 rounded-lg border border-stone-200 bg-white object-contain"
                            />
                          ) : (
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center text-[10px] leading-tight text-stone-400">
                              No photo
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="break-words font-medium text-stone-900">
                              {product.name}
                            </p>
                            {product.is_featured ? (
                              <span className="mt-1 inline-flex rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-600">
                                Featured
                              </span>
                            ) : null}
                            <p className="mt-1 break-words text-xs text-stone-600">
                              SKU: {product.sku ?? "—"}
                            </p>
                            <p className="break-words text-xs text-stone-500">
                              {product.category_name ?? "Uncategorized"}
                            </p>
                            <p className="break-words text-xs text-stone-500">
                              Supplier: {product.supplier_name ?? "—"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3" data-label="Price">
                        <span className="font-medium text-stone-900">
                          {formatCents(product.price_cents)}
                        </span>
                        {product.sale_price_cents !== null ? (
                          <span className="mt-1 block text-xs font-medium text-red-700">
                            Sale {formatCents(product.sale_price_cents)}
                          </span>
                        ) : null}
                        {product.supplier_cost_cents !== null ? (
                          <span className="mt-1 block text-xs text-stone-500">
                            Cost {formatCents(product.supplier_cost_cents)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3" data-label="Stock">
                        {product.made_to_order ? (
                          <span className="text-stone-600">
                            Ordered per sale
                          </span>
                        ) : isSoldOut ? (
                          <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-800">
                            Sold out
                          </span>
                        ) : isLow ? (
                          <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-800">
                            {product.stock_qty} left
                          </span>
                        ) : (
                          <span className="text-stone-700">
                            {product.stock_qty} in stock
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3" data-label="Made to order">
                        <label className="relative inline-flex cursor-pointer items-center">
                          <input
                            type="checkbox"
                            role="switch"
                            checked={product.made_to_order}
                            onChange={(event) =>
                              void setProductMadeToOrder(
                                product,
                                event.target.checked,
                              )
                            }
                            disabled={busyId === product.id}
                            className="peer sr-only"
                            aria-label={
                              product.made_to_order
                                ? `Stop making ${product.name} to order`
                                : `Make ${product.name} to order`
                            }
                          />
                          <span
                            aria-hidden="true"
                            className="relative h-6 w-11 rounded-full bg-stone-300 transition peer-checked:bg-stone-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition after:content-[''] peer-checked:after:translate-x-5 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                          />
                        </label>
                      </td>
                      <td className="px-3 py-3" data-label="Status">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusBadge(product.status)}`}
                          >
                            {statusLabel(product.status)}
                          </span>
                          {product.status === "draft" &&
                          product.price_cents === 0 ? (
                            <span
                              data-testid="price-needed-badge"
                              className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-800"
                            >
                              Price needed
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-3" data-label="Actions">
                        <AdminRowActions>
                          {product.status !== "archived" ? (
                            <button
                              type="button"
                              onClick={() => void toggleProductStatus(product)}
                              disabled={busyId === product.id}
                              className={`${adminRowActionButtonClass} ${adminRowActionDisabledClass}`}
                              aria-label={
                                product.status === "active"
                                  ? `Move ${product.name} to draft`
                                  : `Publish ${product.name}`
                              }
                            >
                              {product.status === "active"
                                ? "Unpublish"
                                : "Publish"}
                            </button>
                          ) : null}
                          <Link
                            href={`/admin/products/${product.id}`}
                            className={adminRowActionButtonClass}
                          >
                            Edit
                          </Link>
                          <button
                            type="button"
                            onClick={() => void duplicateProduct(product)}
                            disabled={busyId === product.id}
                            className={`${adminRowActionButtonClass} ${adminRowActionDisabledClass}`}
                          >
                            Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmProduct(product)}
                            disabled={busyId === product.id}
                            className={`${adminRowActionDangerClass} ${adminRowActionDisabledClass}`}
                          >
                            Delete
                          </button>
                        </AdminRowActions>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {loadStatus === "ready" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 px-4 py-3 text-sm text-stone-600">
            <p>
              Showing {start}–{end} of {total}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={page <= 1}
                className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-xs text-stone-500">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((value) => value + 1)}
                disabled={page >= totalPages}
                className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmProduct !== null}
        title="Delete this product?"
        description={
          confirmProduct
            ? `"${confirmProduct.name}" will be permanently removed from the catalog. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete product"
        busy={busyId === confirmProduct?.id}
        onCancel={() => setConfirmProduct(null)}
        onConfirm={() => {
          if (confirmProduct) {
            void deleteProduct(confirmProduct);
          }
        }}
      />

      <ConfirmDialog
        open={publishConfirmOpen}
        title={`Publish ${readyCount} ready product${
          readyCount === 1 ? "" : "s"
        }?`}
        description={`Filter: ${filterDescription}. This publishes only drafts matching the current filter that have a price of at least $1.00, a price above supplier cost, a category, a name and SKU, and at least one photo. Products already live on the website are untouched.`}
        confirmLabel="Publish ready products"
        confirmTone="primary"
        busy={publishBusy}
        typedConfirmation={
          readyCount > BULK_PUBLISH_CONFIRM_THRESHOLD
            ? {
                word: BULK_PUBLISH_CONFIRM_WORD,
                label: `Type ${BULK_PUBLISH_CONFIRM_WORD} to confirm`,
                hint: `This batch publishes ${readyCount} products.`,
              }
            : undefined
        }
        onCancel={() => setPublishConfirmOpen(false)}
        onConfirm={() => void publishReadyProducts()}
      />

      {deleteDraftsOpen ? (
        <DeleteDraftsDialog
          open
          filter={filterPayload}
          filterDescription={filterDescription}
          counts={{
            matchedDrafts: currentCounts?.drafts ?? 0,
            deletableDrafts: deletableDraftCount,
            draftsInOrders: currentCounts?.drafts_in_orders ?? 0,
          }}
          onClose={() => setDeleteDraftsOpen(false)}
          onDeleted={handleDraftsDeleted}
        />
      ) : null}

      {categoryFetchOpen ? (
        <SupplierCategoryFetchDialog
          categories={categoryOptions}
          onClose={() => setCategoryFetchOpen(false)}
          onApplied={() => {
            refreshAll();
          }}
        />
      ) : null}

      {pricePanelOpen ? (
        <PriceChangePanel
          open
          categories={categories}
          suppliers={suppliers}
          onClose={() => setPricePanelOpen(false)}
          onChanged={refreshAll}
        />
      ) : null}

      {publishPanelOpen ? (
        <PublishAllDialog
          open
          suppliers={suppliers}
          onClose={() => setPublishPanelOpen(false)}
          onChanged={refreshAll}
        />
      ) : null}

      {nameCleanupOpen ? (
        <ProductNameCleanupDialog
          open
          suppliers={suppliers}
          onClose={() => setNameCleanupOpen(false)}
          onChanged={refreshAll}
        />
      ) : null}

      {supplierDeleteOpen ? (
        <SupplierDeleteDialog
          open
          suppliers={suppliers}
          onClose={() => setSupplierDeleteOpen(false)}
          onChanged={refreshAll}
        />
      ) : null}

      {bulkCategoryOpen ? (
        <BulkCategoryDialog
          categories={categoryOptions}
          selectedIds={[...selectedIds]}
          search={search}
          supplierId={supplierId}
          supplierName={
            suppliers.find((supplier) => supplier.id === supplierId)
              ?.name ?? null
          }
          onClose={() => setBulkCategoryOpen(false)}
          onApplied={(message) => {
            setBulkCategoryOpen(false);
            setSelectedIds(new Set());
            showToast("success", message);
            refreshAll();
          }}
        />
      ) : null}
    </div>
  );
}
