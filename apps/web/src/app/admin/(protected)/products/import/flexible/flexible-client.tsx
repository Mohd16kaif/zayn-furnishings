"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AUTO_COFFEE_END,
  AUTO_COFFEE_END_LABEL,
  FLEXIBLE_IMPORT_MAX_BYTES,
  FLEXIBLE_TARGET_FIELDS,
  FLEXIBLE_TARGET_LABELS,
  type FlexibleCategorySuggestion,
  type FlexibleColumnSuggestion,
  type FlexibleImportConfig,
  type FlexibleImportOptions,
  type FlexibleTargetField,
} from "@zayn/shared";
import {
  AdminApiError,
  adminFetch,
  adminUpload,
  type AdminProductImportResult,
  type AdminProductImportRow,
  type AdminSupplier,
  type AdminSupplierPhotoFetchFailedItem,
  type AdminSupplierPhotoFetchJob,
} from "@/lib/adminApi";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";
import {
  filterImportPreviewRows,
  toggleImportPreviewFilter,
  type ImportPreviewFilterKey,
} from "@/lib/importPreviewFilter";

type FlexibleProfile = {
  id: string;
  name: string;
  header_fingerprint: string;
  config: FlexibleImportConfig;
  created_at: string;
  updated_at: string;
};

type FlexibleAnalysis = {
  headers: string[];
  samples: string[][];
  rowCount: number;
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
  format: "csv" | "tsv" | "xlsx" | "pdf";
  fingerprint: string;
  suggestions: FlexibleColumnSuggestion[];
  defaultOptions: FlexibleImportOptions;
  defaultConfig: FlexibleImportConfig;
  categorySuggestions: FlexibleCategorySuggestion[];
  hasMemberItems: boolean;
  categories: Array<{ id: string; slug: string; name: string }>;
  sheets: Array<{ name: string; rowCount: number; headers: string[] }>;
  selectedSheets: string[];
  canMergeSheets: boolean;
  warnings: string[];
};

type FlexibleAnalyzeResponse = FlexibleAnalysis & {
  exact_profile: FlexibleProfile | null;
  closest_profile: {
    profile: FlexibleProfile;
    matched_headers: number;
    new_headers: string[];
  } | null;
};

type FlexiblePreviewRow = AdminProductImportRow & {
  source?: Record<string, string>;
  hasPrice: boolean;
  hasImage: boolean;
  hasCategory: boolean;
};

type FlexiblePreview = {
  rows: FlexiblePreviewRow[];
  sourceHeaders: string[];
  blockingReasons: string[];
  totals: {
    rows: number;
    create: number;
    skip_existing_sku: number;
    error: number;
    warnings: number;
  };
  warnings: string[];
  preview_token: string;
  supplier_id: string;
  supplier_name: string;
  file_hash: string;
  virtual_file_hash: string;
  rowsWithoutPrice: number;
  rowsWithoutImage: number;
  rowsWithoutCategory: number;
  sampleProducts: Array<{
    line: number;
    sku: string;
    name: string;
    priceCents: number;
    categorySlug: string | null;
    imageUrls: number;
    status: string;
  }>;
};

type FlexibleApplyResult = AdminProductImportResult & {
  created: number;
  skipped: number;
  errors: number;
  pending_images: number;
  photo_download_started: boolean;
};

const NEW_SUPPLIER = "__new__";
const ACCEPTED_EXTENSIONS = [".csv", ".tsv", ".xlsx", ".pdf"];
const TABLE_PAGE_SIZE = 25;

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10";

const CONFIDENCE_CLASS: Record<string, string> = {
  sure: "bg-green-100 text-green-800",
  guess: "bg-amber-100 text-amber-900",
  none: "bg-stone-100 text-stone-600",
};

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError) {
    if (error.status === 413) {
      return "The file must be 20 MB or smaller.";
    }

    return error.message;
  }

  return error instanceof Error ? error.message : fallback;
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function photoFetchStatusLabel(job: AdminSupplierPhotoFetchJob): string {
  switch (job.status) {
    case "pending":
    case "running":
      return "Fetching supplier photos...";
    case "completed":
      return "Photo fetch finished.";
    case "cancelled":
      return "Photo fetch cancelled.";
    case "failed":
      return "Photo fetch failed.";
    default:
      return `Photo fetch ${job.status}.`;
  }
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function pruneConfig(
  config: FlexibleImportConfig,
  headers: string[],
  fallback: FlexibleImportConfig,
): FlexibleImportConfig {
  const columnMapping: Record<string, FlexibleTargetField> = {};

  for (const header of headers) {
    columnMapping[header] =
      config.columnMapping?.[header] ??
      fallback.columnMapping[header] ??
      "ignore";
  }

  return {
    columnMapping,
    options: { ...fallback.options, ...config.options },
    categoryMapping: { ...config.categoryMapping },
    ...(config.sheet ?? fallback.sheet
      ? { sheet: config.sheet ?? fallback.sheet ?? null }
      : {}),
  };
}

export function FlexibleImportProductsClient() {
  const [profiles, setProfiles] = useState<FlexibleProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [newSupplierName, setNewSupplierName] = useState("");
  const [supplierError, setSupplierError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [analysis, setAnalysis] =
    useState<FlexibleAnalyzeResponse | null>(null);
  const [config, setConfig] = useState<FlexibleImportConfig | null>(
    null,
  );
  const [showMapping, setShowMapping] = useState(true);
  const [newHeaders, setNewHeaders] = useState<string[]>([]);
  const [preview, setPreview] = useState<FlexiblePreview | null>(null);
  const [tablePage, setTablePage] = useState(1);
  const [rowFilter, setRowFilter] =
    useState<ImportPreviewFilterKey | null>(null);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);
  const [applyResult, setApplyResult] =
    useState<FlexibleApplyResult | null>(null);
  const [photoFetchJob, setPhotoFetchJob] =
    useState<AdminSupplierPhotoFetchJob | null>(null);
  const [photoFetchFillDescription, setPhotoFetchFillDescription] =
    useState(false);
  const [photoFetchStarting, setPhotoFetchStarting] = useState(false);
  const [photoFetchCancelling, setPhotoFetchCancelling] = useState(false);
  const [photoFetchDownloading, setPhotoFetchDownloading] = useState(false);
  const [photoFetchPollTick, setPhotoFetchPollTick] = useState(0);
  const [photoFetchError, setPhotoFetchError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"idle" | "analyzing" | "previewing" | "applying">(
    "idle",
  );
  const [profileBusy, setProfileBusy] = useState(false);
  const [renameProfile, setRenameProfile] =
    useState<FlexibleProfile | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteProfile, setDeleteProfile] =
    useState<FlexibleProfile | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toasts, showToast, dismissToast } = useAdminToast();

  useEffect(() => {
    let cancelled = false;

    async function loadProfiles() {
      try {
        const data = await adminFetch<FlexibleProfile[]>(
          "/admin/products/import/profiles",
        );

        if (!cancelled) {
          setProfiles(data);
        }
      } catch {
        // Profiles are optional; the analysis still works without them.
      }
    }

    void loadProfiles();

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
        // The supplier select stays empty if suppliers cannot be loaded.
      }
    }

    void loadSuppliers();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadLatestJob() {
      try {
        const data = await adminFetch<{
          job: AdminSupplierPhotoFetchJob | null;
        }>("/admin/products/import/photo-fetch/latest");

        if (!cancelled && data.job) {
          setPhotoFetchJob(data.job);
        }
      } catch {
        // The photo fetch panel still works after the next start.
      }
    }

    void loadLatestJob();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (
      !photoFetchJob ||
      (photoFetchJob.status !== "running" &&
        photoFetchJob.status !== "pending")
    ) {
      return;
    }

    let cancelled = false;
    const jobId = photoFetchJob.id;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const data = await adminFetch<{
            job: AdminSupplierPhotoFetchJob;
          }>(`/admin/products/import/photo-fetch/${jobId}`);

          if (!cancelled) {
            setPhotoFetchJob(data.job);
          }
        } catch {
          if (!cancelled) {
            setPhotoFetchPollTick((value) => value + 1);
          }
        }
      })();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [photoFetchJob, photoFetchPollTick]);

  const photoFetchRunning =
    photoFetchJob?.status === "running" ||
    photoFetchJob?.status === "pending";

  const mapping = config?.columnMapping ?? {};
  const hasName = Object.values(mapping).includes("name");
  const hasSku = Object.values(mapping).includes("sku");
  const hasCategory = Object.values(mapping).includes("category");
  const canContinue =
    hasName && (hasSku || config?.options.useNameAsSku);
  const hasSupplierChoice = Boolean(
    (supplierId && supplierId !== NEW_SUPPLIER) ||
      (supplierId === NEW_SUPPLIER && newSupplierName.trim()),
  );

  function resetOutput(): void {
    setPreview(null);
    setTablePage(1);
    setRowFilter(null);
    setConfirmImportOpen(false);
    setApplyResult(null);
    setPhotoFetchFillDescription(false);
    setPhotoFetchError("");
    setError("");
  }

  async function ensureSupplier(): Promise<string | null> {
    if (supplierId && supplierId !== NEW_SUPPLIER) {
      return supplierId;
    }

    if (supplierId !== NEW_SUPPLIER) {
      setSupplierError("Choose a supplier before importing.");
      return null;
    }

    const name = newSupplierName.trim();

    if (!name) {
      setSupplierError("Enter a name for the new supplier.");
      return null;
    }

    try {
      const saved = await adminFetch<AdminSupplier>("/admin/suppliers", {
        method: "POST",
        json: { name },
      });
      setSuppliers((previous) =>
        previous.some((item) => item.id === saved.id)
          ? previous
          : [...previous, saved].sort((a, b) =>
              a.name.localeCompare(b.name),
            ),
      );
      setSupplierId(saved.id);
      setNewSupplierName("");
      setSupplierError("");
      return saved.id;
    } catch (createError) {
      setSupplierError(
        errorMessage(createError, "Could not add the supplier. Please try again."),
      );
      return null;
    }
  }

  function selectFile(next: File): void {
    resetOutput();
    setAnalysis(null);
    setConfig(null);
    setNewHeaders([]);
    setFileError("");

    const lowerName = next.name.toLowerCase();

    if (
      !ACCEPTED_EXTENSIONS.some((extension) =>
        lowerName.endsWith(extension),
      )
    ) {
      setFile(null);
      setFileError(
        "Choose a CSV, TSV, XLSX or text-based PDF file.",
      );
      return;
    }

    if (next.size === 0) {
      setFile(null);
      setFileError("The file is empty.");
      return;
    }

    if (next.size > FLEXIBLE_IMPORT_MAX_BYTES) {
      setFile(null);
      setFileError("The file must be 20 MB or smaller.");
      return;
    }

    setFile(next);
    void analyzeFile(next);
  }

  async function analyzeFile(
    next: File,
    configOverride?: Partial<FlexibleImportConfig>,
  ): Promise<void> {
    setStatus("analyzing");
    setError("");
    setPreview(null);
    setTablePage(1);
    setRowFilter(null);

    try {
      const form = new FormData();
      form.append("file", next);

      if (configOverride) {
        form.append("config", JSON.stringify(configOverride));
      }

      const data = await adminUpload<FlexibleAnalyzeResponse>(
        "/admin/products/import/flexible/analyze",
        form,
      );

      setAnalysis(data);
      let nextConfig = pruneConfig(
        data.defaultConfig,
        data.headers,
        data.defaultConfig,
      );

      if (configOverride) {
        nextConfig = pruneConfig(
          data.defaultConfig,
          data.headers,
          data.defaultConfig,
        );
        setShowMapping(true);
        setNewHeaders([]);
        setProfileName("");
      } else if (data.exact_profile) {
        nextConfig = pruneConfig(
          data.exact_profile.config,
          data.headers,
          data.defaultConfig,
        );
        setProfileName(data.exact_profile.name);
        setShowMapping(false);
        setNewHeaders([]);
        setConfig(nextConfig);
        await previewWith(next, nextConfig);
      } else if (data.closest_profile) {
        nextConfig = pruneConfig(
          data.closest_profile.profile.config,
          data.headers,
          data.defaultConfig,
        );
        setProfileName(data.closest_profile.profile.name);
        setShowMapping(true);
        setNewHeaders(data.closest_profile.new_headers);
        setConfig(nextConfig);
      } else {
        setShowMapping(true);
        setNewHeaders([]);
        setConfig(nextConfig);
        setProfileName("");
      }

      if (configOverride) {
        setConfig(nextConfig);
      }
    } catch (analyzeError) {
      setError(
        errorMessage(analyzeError, "Could not read the file."),
      );
    } finally {
      setStatus("idle");
    }
  }

  async function previewWith(
    nextFile: File,
    nextConfig: FlexibleImportConfig,
  ): Promise<void> {
    const resolvedSupplierId = await ensureSupplier();

    if (!resolvedSupplierId) {
      return;
    }

    setStatus("previewing");
    setError("");
    setPreview(null);
    setTablePage(1);
    setRowFilter(null);
    setApplyResult(null);

    try {
      const form = new FormData();
      form.append("file", nextFile);
      form.append("config", JSON.stringify(nextConfig));
      form.append("supplier_id", resolvedSupplierId);
      const data = await adminUpload<FlexiblePreview>(
        "/admin/products/import/flexible/preview",
        form,
      );
      setPreview(data);
    } catch (previewError) {
      setError(
        errorMessage(previewError, "Could not preview the import."),
      );
    } finally {
      setStatus("idle");
    }
  }

  function updateMapping(
    header: string,
    target: FlexibleTargetField,
  ): void {
    if (!config) {
      return;
    }

    const nextConfig = {
      ...config,
      columnMapping: {
        ...config.columnMapping,
        [header]: target,
      },
    };
    const wasCategory = config.columnMapping[header] === "category";
    const isCategory = target === "category";

    setConfig(nextConfig);
    setPreview(null);
    setTablePage(1);

    if (wasCategory !== isCategory) {
      void refreshAnalysisWith(nextConfig);
    }
  }

  function updateOptions(
    next: Partial<FlexibleImportOptions>,
  ): void {
    if (!config) {
      return;
    }

    setConfig({
      ...config,
      options: { ...config.options, ...next },
    });
    setPreview(null);
  }

  function updateCategory(value: string, slug: string): void {
    if (!config) {
      return;
    }

    setConfig({
      ...config,
      categoryMapping: {
        ...config.categoryMapping,
        [value]: slug || null,
      },
    });
    setPreview(null);
  }

  async function refreshAnalysisWith(
    configToUse: FlexibleImportConfig,
  ): Promise<void> {
    if (!file) {
      return;
    }

    setStatus("analyzing");
    setError("");

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("config", JSON.stringify(configToUse));
      const data = await adminUpload<FlexibleAnalyzeResponse>(
        "/admin/products/import/flexible/analyze",
        form,
      );
      setAnalysis(data);
      setConfig({
        ...configToUse,
        categoryMapping: data.defaultConfig.categoryMapping,
      });
      setPreview(null);
      setTablePage(1);
    } catch (refreshError) {
      setError(
        errorMessage(
          refreshError,
          "Could not refresh the category values.",
        ),
      );
    } finally {
      setStatus("idle");
    }
  }

  async function refreshCategories(): Promise<void> {
    if (!config) {
      return;
    }

    await refreshAnalysisWith(config);
  }

  function handleSheetChange(sheet: string): void {
    if (!file) {
      return;
    }

    void analyzeFile(file, {
      sheet: sheet === "__all__" ? null : sheet,
    });
  }

  async function saveProfile(): Promise<void> {
    if (!analysis || !config || !profileName.trim() || profileBusy) {
      return;
    }

    setProfileBusy(true);

    try {
      const saved = await adminFetch<FlexibleProfile>(
        "/admin/products/import/profiles",
        {
          method: "POST",
          json: {
            name: profileName.trim(),
            headerFingerprint: analysis.fingerprint,
            config,
          },
        },
      );
      setProfiles((previous) => [...previous, saved]);
      showToast("success", `Saved the "${saved.name}" mapping.`);
    } catch (saveError) {
      showToast(
        "error",
        errorMessage(saveError, "Could not save the mapping profile."),
      );
    } finally {
      setProfileBusy(false);
    }
  }

  async function confirmRename(): Promise<void> {
    if (!renameProfile || !renameValue.trim()) {
      return;
    }

    try {
      const updated = await adminFetch<FlexibleProfile>(
        `/admin/products/import/profiles/${renameProfile.id}`,
        {
          method: "PATCH",
          json: { name: renameValue.trim() },
        },
      );
      setProfiles((previous) =>
        previous.map((item) =>
          item.id === updated.id ? updated : item,
        ),
      );
      setRenameProfile(null);
      showToast("success", "Profile renamed.");
    } catch (renameError) {
      showToast(
        "error",
        errorMessage(renameError, "Could not rename the profile."),
      );
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteProfile) {
      return;
    }

    try {
      await adminFetch(
        `/admin/products/import/profiles/${deleteProfile.id}`,
        { method: "DELETE" },
      );
      setProfiles((previous) =>
        previous.filter((item) => item.id !== deleteProfile.id),
      );
      setDeleteProfile(null);
      showToast("success", "Profile deleted.");
    } catch (deleteError) {
      showToast(
        "error",
        errorMessage(deleteError, "Could not delete the profile."),
      );
    }
  }

  async function applyImport(): Promise<void> {
    if (!file || !config || !preview || status === "applying") {
      return;
    }

    setConfirmImportOpen(false);
    setStatus("applying");
    setError("");

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("config", JSON.stringify(config));
      form.append("preview_token", preview.preview_token);
      form.append("supplier_id", preview.supplier_id);
      const data = await adminUpload<FlexibleApplyResult>(
        "/admin/products/import/flexible/apply",
        form,
      );
      setApplyResult(data);
      showToast(
        "success",
        `Import finished: ${data.created} created, ${data.skipped} skipped, ${data.errors} problem rows skipped.`,
      );
    } catch (applyError) {
      setError(
        errorMessage(applyError, "Could not apply the import."),
      );
    } finally {
      setStatus("idle");
    }
  }

  async function startPhotoFetch(): Promise<void> {
    if (
      !file ||
      !config ||
      !preview ||
      photoFetchStarting ||
      photoFetchRunning
    ) {
      return;
    }

    setPhotoFetchStarting(true);
    setPhotoFetchError("");

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("config", JSON.stringify(config));
      form.append(
        "fill_description",
        photoFetchFillDescription ? "true" : "false",
      );
      const data = await adminUpload<{
        job: AdminSupplierPhotoFetchJob;
      }>("/admin/products/import/photo-fetch/start", form);
      setPhotoFetchJob(data.job);
      showToast("success", "Supplier photo fetch started.");
    } catch (fetchError) {
      setPhotoFetchError(
        errorMessage(fetchError, "Could not start the photo fetch."),
      );
    } finally {
      setPhotoFetchStarting(false);
    }
  }

  async function cancelPhotoFetch(): Promise<void> {
    if (!photoFetchJob || photoFetchCancelling) {
      return;
    }

    setPhotoFetchCancelling(true);
    setPhotoFetchError("");

    try {
      const data = await adminFetch<{
        job: AdminSupplierPhotoFetchJob;
      }>(
        `/admin/products/import/photo-fetch/${photoFetchJob.id}/cancel`,
        { method: "POST" },
      );
      setPhotoFetchJob(data.job);
      showToast("success", "Photo fetch cancellation requested.");
    } catch (cancelError) {
      setPhotoFetchError(
        errorMessage(cancelError, "Could not cancel the photo fetch."),
      );
    } finally {
      setPhotoFetchCancelling(false);
    }
  }

  async function downloadPhotoFetchFailed(): Promise<void> {
    if (!photoFetchJob || photoFetchDownloading) {
      return;
    }

    setPhotoFetchDownloading(true);
    setPhotoFetchError("");

    try {
      const data = await adminFetch<{
        items: AdminSupplierPhotoFetchFailedItem[];
      }>(
        `/admin/products/import/photo-fetch/${photoFetchJob.id}/failed`,
      );
      const lines = [
        "sku,product_page_url,reason",
        ...data.items.map((item) =>
          [
            item.sku,
            item.product_page_url ?? "",
            item.reason ?? "",
          ]
            .map(csvCell)
            .join(","),
        ),
      ];
      const blob = new Blob([`${lines.join("\r\n")}\r\n`], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = "photo-fetch-failed.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setPhotoFetchError(
        errorMessage(
          downloadError,
          "Could not download the failed photo list.",
        ),
      );
    } finally {
      setPhotoFetchDownloading(false);
    }
  }

  const problemRows = useMemo(
    () =>
      preview?.rows.filter((row) => row.status === "error") ?? [],
    [preview],
  );
  const problemsHref = useMemo(() => {
    if (problemRows.length === 0) {
      return null;
    }

    const lines = [
      "row,sku,name,reason",
      ...problemRows.map((row) =>
        [row.line, row.sku, row.name, row.reason ?? ""]
          .map((value) =>
            `"${String(value).replace(/"/g, '""')}"`,
          )
          .join(","),
      ),
    ];

    return `data:text/csv;charset=utf-8,${encodeURIComponent(
      `${lines.join("\r\n")}\r\n`,
    )}`;
  }, [problemRows]);
  const blockingReasons = preview?.blockingReasons ?? [];
  const sourceHeaders = preview?.sourceHeaders ?? [];
  const filteredPreviewRows = preview
    ? filterImportPreviewRows(preview.rows, rowFilter)
    : [];
  const allSkusAlreadyExist = Boolean(
    preview &&
      preview.totals.create === 0 &&
      preview.totals.error === 0 &&
      preview.totals.skip_existing_sku > 0 &&
      preview.totals.skip_existing_sku === preview.totals.rows,
  );
  const totalPages = Math.max(
    1,
    Math.ceil(filteredPreviewRows.length / TABLE_PAGE_SIZE),
  );
  const currentPage = Math.min(Math.max(1, tablePage), totalPages);
  const pageStart = (currentPage - 1) * TABLE_PAGE_SIZE;
  const pagedRows = filteredPreviewRows.slice(
    pageStart,
    pageStart + TABLE_PAGE_SIZE,
  );
  const selectedSheetValue =
    analysis && analysis.selectedSheets.length > 1
      ? "__all__"
      : analysis?.selectedSheets[0] ?? "";
  const photoFetchTotal = photoFetchJob?.total_items ?? 0;
  const photoFetchProcessed = photoFetchJob?.processed_items ?? 0;
  const photoFetchPercent =
    photoFetchTotal > 0
      ? Math.min(
          100,
          Math.round((photoFetchProcessed / photoFetchTotal) * 100),
        )
      : 0;
  const photoFetchNeedsImport = Boolean(
    preview && preview.totals.create > 0 && applyResult === null,
  );
  const photoFetchCanStart = Boolean(
    file &&
      config &&
      preview &&
      status === "idle" &&
      !photoFetchStarting &&
      !photoFetchRunning &&
      !photoFetchNeedsImport,
  );

  return (
    <div>
      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
            Catalog
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Import products
          </h1>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Upload a CSV, TSV, XLSX or text-based PDF file up to{" "}
            {formatBytes(FLEXIBLE_IMPORT_MAX_BYTES)} and 5,000 product rows.
            The file type is detected automatically. Scanned PDFs are not
            supported.
          </p>
        </div>
        <Link
          href="/admin/products"
          className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
        >
          Back to Products
        </Link>
      </div>

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-stone-900">
          1. Choose a supplier file
        </h2>
        <div className="mt-3 max-w-md">
          <label
            htmlFor="flexible-import-supplier"
            className="block text-xs font-medium uppercase tracking-wide text-stone-500"
          >
            Supplier
          </label>
          <select
            id="flexible-import-supplier"
            value={supplierId}
            onChange={(event) => {
              setSupplierId(event.target.value);
              setSupplierError("");
              setPreview(null);
              setApplyResult(null);
            }}
            disabled={status === "previewing" || status === "applying"}
            className={`${inputClass} mt-1`}
          >
            <option value="">Choose a supplier</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
            <option value={NEW_SUPPLIER}>Add a new supplier</option>
          </select>
          {supplierId === NEW_SUPPLIER ? (
            <input
              type="text"
              value={newSupplierName}
              onChange={(event) => {
                setNewSupplierName(event.target.value);
                setSupplierError("");
                setPreview(null);
                setApplyResult(null);
              }}
              maxLength={120}
              disabled={status === "previewing" || status === "applying"}
              placeholder="New supplier name"
              aria-label="New supplier name"
              className={`${inputClass} mt-2`}
            />
          ) : null}
          {supplierError ? (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {supplierError}
            </p>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={status !== "idle" && status !== "analyzing"}
            className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Choose file
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.tsv,.xlsx,.pdf,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
            className="sr-only"
            onChange={(event) => {
              const next = event.target.files?.[0];

              if (next) {
                selectFile(next);
              }

              event.target.value = "";
            }}
          />
          {file ? (
            <span className="min-w-0 break-words text-sm text-stone-600">
              {file.name} ({formatBytes(file.size)})
            </span>
          ) : null}
        </div>
        {fileError ? (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {fileError}
          </p>
        ) : null}
        {status === "analyzing" ? (
          <p className="mt-3 text-sm text-stone-600" role="status">
            Reading the file and suggesting a mapping...
          </p>
        ) : null}
      </section>

      {error ? (
        <p className="mt-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      {analysis && config ? (
        <>
          <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-stone-900">
                  2. Check the mapping
                </h2>
                <p className="mt-1 break-words text-sm text-stone-600">
                  {analysis.rowCount} rows, {analysis.headers.length}{" "}
                  columns,{" "}
                  {analysis.format === "xlsx"
                    ? "Excel workbook"
                    : analysis.format === "pdf"
                      ? "PDF table"
                      : `${analysis.encoding.toUpperCase()}, ${
                          analysis.delimiter === "\t"
                            ? "tab"
                            : analysis.delimiter === ";"
                              ? "semicolon"
                              : "comma"
                        } separated`}
                  .
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {showMapping ? null : (
                  <button
                    type="button"
                    onClick={() => setShowMapping(true)}
                    className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Change mapping
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMapping(true);
                    setPreview(null);
                  }}
                  className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
                >
                  Edit column mapping
                </button>
              </div>
            </div>

            {analysis.format === "xlsx" &&
            analysis.sheets.length > 1 ? (
              <div className="mt-4 max-w-md">
                <label
                  htmlFor="flexible-import-sheet"
                  className="block text-xs font-medium uppercase tracking-wide text-stone-500"
                >
                  Sheet
                </label>
                <select
                  id="flexible-import-sheet"
                  value={selectedSheetValue}
                  onChange={(event) =>
                    handleSheetChange(event.target.value)
                  }
                  disabled={status !== "idle" && status !== "analyzing"}
                  className={`${inputClass} mt-1`}
                >
                  {analysis.canMergeSheets ? (
                    <option value="__all__">
                      All {analysis.sheets.length} sheets (
                      {analysis.sheets.reduce(
                        (total, sheet) => total + sheet.rowCount,
                        0,
                      )}{" "}
                      rows)
                    </option>
                  ) : null}
                  {analysis.sheets.map((sheet) => (
                    <option key={sheet.name} value={sheet.name}>
                      {sheet.name} ({sheet.rowCount} rows,{" "}
                      {sheet.headers.length} columns)
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {analysis.warnings && analysis.warnings.length > 0 ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-800">
                {analysis.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}

            {analysis.exact_profile && !showMapping ? (
              <p className="mt-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                Using the saved &quot;{analysis.exact_profile.name}&quot;
                {" "}profile.
                {" "}
                <button
                  type="button"
                  onClick={() => setShowMapping(true)}
                  className="font-medium underline underline-offset-2"
                >
                  Change mapping
                </button>
              </p>
            ) : null}

            {newHeaders.length > 0 ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                This file has {newHeaders.length} new column
                {newHeaders.length === 1 ? "" : "s"}. They are highlighted
                below and set to Ignore until you choose a target.
              </p>
            ) : null}

            {!canContinue ? (
              <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
                Map a Name column and a SKU column before continuing. Without
                SKU, choose &quot;Use the product name as SKU&quot; below.
              </p>
            ) : null}

            {showMapping ? (
              <>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {analysis.headers.map((header) => {
                    const suggestion = analysis.suggestions.find(
                      (item) => item.header === header,
                    ) as FlexibleColumnSuggestion | undefined;
                    const index = analysis.headers.indexOf(header);
                    const samples = analysis.samples.map(
                      (row) => row[index] ?? "",
                    );
                    const isNew = newHeaders.includes(header);

                    return (
                      <div
                        key={header}
                        className={`min-w-0 rounded-xl border p-3 ${
                          isNew || suggestion?.needsChoice
                            ? "border-amber-300 bg-amber-50"
                            : "border-stone-200 bg-stone-50"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="min-w-0 break-words text-sm font-medium text-stone-900">
                            {header}
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                              CONFIDENCE_CLASS[suggestion?.confidence ?? "none"]
                            }`}
                          >
                            {suggestion?.confidence ?? "none"}
                          </span>
                        </div>
                        <div className="mt-2 space-y-1">
                          {samples.map((sample, sampleIndex) => (
                            <p
                              key={`${header}-${sampleIndex}`}
                              className="break-words font-mono text-xs text-stone-500"
                            >
                              {sample || "(blank)"}
                            </p>
                          ))}
                        </div>
                        <label className="mt-2 block text-xs font-medium uppercase tracking-wide text-stone-500">
                          Map to
                        </label>
                        <select
                          value={mapping[header] ?? "ignore"}
                          aria-label={`Mapping for ${header}`}
                          onChange={(event) =>
                            updateMapping(
                              header,
                              event.target.value as FlexibleTargetField,
                            )
                          }
                          className={`${inputClass} mt-1`}
                        >
                          {FLEXIBLE_TARGET_FIELDS.map((target) => (
                            <option key={target} value={target}>
                              {FLEXIBLE_TARGET_LABELS[target]}
                            </option>
                          ))}
                        </select>
                        {suggestion?.needsChoice ? (
                          <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs leading-5 text-amber-900">
                            Needs your choice:{" "}
                            {suggestion.reason ||
                              "Check this column mapping."}
                          </p>
                        ) : suggestion?.reason ? (
                          <p className="mt-2 text-xs leading-5 text-stone-500">
                            {suggestion.reason}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 grid gap-4 rounded-xl border border-stone-200 bg-stone-50 p-3 md:grid-cols-2">
                  <label className="flex items-start gap-2 text-sm text-stone-800">
                    <input
                      type="checkbox"
                      checked={config.options.convertAllCaps}
                      onChange={(event) =>
                        updateOptions({
                          convertAllCaps: event.target.checked,
                        })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-stone-300"
                    />
                    <span>
                      Convert ALL CAPS names and descriptions to normal case
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-sm text-stone-800">
                    <input
                      type="checkbox"
                      checked={config.options.includePieces}
                      onChange={(event) =>
                        updateOptions({
                          includePieces: event.target.checked,
                        })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-stone-300"
                    />
                    <span>
                      Add the included pieces to the description
                      {analysis.hasMemberItems
                        ? ""
                        : " (not available in this file)"}
                    </span>
                  </label>
                  <label className="block text-sm text-stone-800">
                    <span className="text-xs font-medium uppercase tracking-wide text-stone-500">
                      Price unit
                    </span>
                    <select
                      value={config.options.priceUnit}
                      onChange={(event) =>
                        updateOptions({
                          priceUnit: event.target.value as
                            | "dollars"
                            | "cents",
                        })
                      }
                      className={`${inputClass} mt-1`}
                    >
                      <option value="dollars">Dollars</option>
                      <option value="cents">Cents</option>
                    </select>
                  </label>
                  <label className="block text-sm text-stone-800">
                    <span className="text-xs font-medium uppercase tracking-wide text-stone-500">
                      Dimension unit
                    </span>
                    <select
                      value={config.options.dimensionUnit}
                      onChange={(event) =>
                        updateOptions({
                          dimensionUnit: event.target.value as
                            | "inches"
                            | "centimeters",
                        })
                      }
                      className={`${inputClass} mt-1`}
                    >
                      <option value="inches">Inches</option>
                      <option value="centimeters">
                        Centimetres (converted to inches)
                      </option>
                    </select>
                  </label>
                  {!hasSku ? (
                    <label className="flex items-start gap-2 text-sm text-stone-800 md:col-span-2">
                      <input
                        type="checkbox"
                        checked={config.options.useNameAsSku}
                        onChange={(event) =>
                          updateOptions({
                            useNameAsSku: event.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <span>
                        Use the product name as SKU. Products with the same
                        name will have the same SKU, so later duplicates are
                        skipped and never modify the first product.
                      </span>
                    </label>
                  ) : null}
                </div>
              </>
            ) : null}
          </section>

          {hasCategory && analysis.categorySuggestions.length > 0 ? (
            <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-stone-900">
                    3. Map categories
                  </h2>
                  <p className="mt-1 text-sm text-stone-600">
                    These are the distinct category values in the file.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshCategories()}
                  disabled={status !== "idle"}
                  className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                >
                  Refresh category values
                </button>
              </div>
              <div className="mt-4 space-y-3">
                {(analysis.categorySuggestions ?? []).map(
                  (item: FlexibleCategorySuggestion) => (
                    <div
                      key={item.value}
                      className="rounded-xl border border-stone-200 bg-stone-50 p-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="min-w-0 break-words text-sm font-medium text-stone-900">
                          {item.value}
                        </p>
                        <span className="text-xs text-stone-500">
                          {item.rows} row{item.rows === 1 ? "" : "s"}
                        </span>
                      </div>
                      <select
                        aria-label={`Category for ${item.value}`}
                        value={
                          config.categoryMapping[item.value] ??
                          ""
                        }
                        onChange={(event) =>
                          updateCategory(
                            item.value,
                            event.target.value,
                          )
                        }
                        className={`${inputClass} mt-2`}
                      >
                        <option value="">No category</option>
                        {analysis.categories.map((category) => (
                          <option
                            key={category.slug}
                            value={category.slug}
                          >
                            {category.name} ({category.slug})
                          </option>
                        ))}
                        <option value={AUTO_COFFEE_END}>
                          {AUTO_COFFEE_END_LABEL}
                        </option>
                      </select>
                    </div>
                  ),
                )}
              </div>
            </section>
          ) : null}

          <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-stone-900">
                  4. Preview and import
                </h2>
                <p className="mt-1 text-sm text-stone-600">
                  Imported products are drafts with stock 0 and made to
                  order. Existing SKUs are skipped and never modified.
                  {hasSupplierChoice
                    ? ""
                    : " Choose or add a supplier above before previewing."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (file && config) {
                    void previewWith(file, config);
                  }
                }}
                disabled={!canContinue || !hasSupplierChoice || status !== "idle"}
                className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {status === "previewing" ? "Previewing..." : "Preview"}
              </button>
            </div>

            {preview ? (
              <div className="mt-4">
                <div className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                  {(
                    [
                      ["rows", "Rows read", preview.totals.rows],
                      ["new", "New products", preview.totals.create],
                      [
                        "skipped",
                        "Existing SKUs skipped",
                        preview.totals.skip_existing_sku,
                      ],
                      [
                        "problems",
                        "Rows with problems",
                        preview.totals.error,
                      ],
                      [
                        "without_price",
                        "Without price",
                        preview.rowsWithoutPrice,
                      ],
                      [
                        "without_image",
                        "Without image",
                        preview.rowsWithoutImage,
                      ],
                      [
                        "without_category",
                        "Without category",
                        preview.rowsWithoutCategory,
                      ],
                    ] as Array<[ImportPreviewFilterKey, string, number]>
                  ).map(([key, label, value]) => {
                    const active = rowFilter === key;

                    return (
                      <button
                        key={key}
                        type="button"
                        data-count-filter={key}
                        aria-pressed={active}
                        onClick={() => {
                          setRowFilter((current) =>
                            toggleImportPreviewFilter(current, key),
                          );
                          setTablePage(1);
                        }}
                        className={`zf-count-card min-h-11 rounded-xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 ${
                          active
                            ? "border-stone-900 bg-white ring-1 ring-stone-900"
                            : "border-stone-200 bg-stone-50 hover:border-stone-400"
                        }`}
                      >
                        <p className="w-full break-words text-xs font-medium uppercase tracking-wide text-stone-500">
                          {label}
                        </p>
                        <p className="mt-1 text-2xl font-semibold text-stone-900">
                          {value}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-stone-500">
                  Click a count to filter the table. Click it again to clear.
                </p>

                {blockingReasons.length > 0 ? (
                  <div
                    role="alert"
                    className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
                  >
                    <p className="font-medium">Import blocked</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {blockingReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {problemsHref ? (
                  <a
                    href={problemsHref}
                    download="import-problems.csv"
                    className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-stone-900 underline underline-offset-2"
                  >
                    Download row problems (CSV)
                  </a>
                ) : null}

                {preview.totals.error > 0 && blockingReasons.length === 0 ? (
                  <p
                    role="status"
                    className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
                  >
                    {preview.totals.error} row
                    {preview.totals.error === 1 ? "" : "s"} with problems
                    will be skipped. You can still import the{" "}
                    {preview.totals.create} valid product
                    {preview.totals.create === 1 ? "" : "s"}.
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-sm text-stone-800">
                    <input
                      type="checkbox"
                      checked={rowFilter === "problems"}
                      onChange={(event) => {
                        setRowFilter(
                          event.target.checked ? "problems" : null,
                        );
                        setTablePage(1);
                      }}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    Problem rows only
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
                    <span>
                      Showing{" "}
                      {filteredPreviewRows.length === 0
                        ? 0
                        : pageStart + 1}
                      –
                      {Math.min(
                        pageStart + TABLE_PAGE_SIZE,
                        filteredPreviewRows.length,
                      )}{" "}
                      of {filteredPreviewRows.length} rows
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setTablePage((page) => Math.max(1, page - 1))
                      }
                      disabled={currentPage <= 1}
                      className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span>
                      Page {currentPage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setTablePage((page) =>
                          Math.min(totalPages, page + 1),
                        )
                      }
                      disabled={currentPage >= totalPages}
                      className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>

                {pagedRows.length > 0 ? (
                  <div className="mt-3 overflow-x-auto rounded-lg border border-stone-200">
                    <table className="w-max min-w-full text-left text-sm">
                      <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                        <tr>
                          <th className="px-3 py-2 font-medium">Row</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Problem</th>
                          {sourceHeaders.map((header) => (
                            <th
                              key={header}
                              className="px-3 py-2 font-medium"
                            >
                              {header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pagedRows.map((row, index) => {
                          const badgeClass =
                            row.status === "create"
                              ? "bg-green-100 text-green-800"
                              : row.status === "error"
                                ? "bg-red-100 text-red-800"
                                : "bg-stone-200 text-stone-700";
                          const statusLabel =
                            row.status === "create"
                              ? "New"
                              : row.status === "error"
                                ? "Problem"
                                : "Existing SKU skipped";

                          return (
                            <tr
                              key={`${pageStart + index}-${row.line}`}
                              className="border-t border-stone-100 align-top"
                            >
                              <td className="px-3 py-2 text-stone-600">
                                {row.line}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${badgeClass}`}
                                >
                                  {statusLabel}
                                </span>
                              </td>
                              <td className="max-w-[320px] break-words px-3 py-2 text-stone-700">
                                {row.reason ??
                                  (row.warnings.length > 0
                                    ? row.warnings.join(" ")
                                    : "—")}
                              </td>
                              {sourceHeaders.map((header) => {
                                const value =
                                  row.source?.[header]?.trim() ?? "";

                                return (
                                  <td
                                    key={header}
                                    className="max-w-[260px] break-words px-3 py-2 text-stone-800"
                                  >
                                    {value || "—"}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-stone-500">
                    {rowFilter === "problems"
                      ? "No problem rows in this file."
                      : rowFilter !== null
                        ? "No rows match this count."
                        : "No parsed rows to show."}
                  </p>
                )}

                {preview.totals.create > 0 ? (
                  <button
                    type="button"
                    onClick={() => setConfirmImportOpen(true)}
                    disabled={
                      status !== "idle" ||
                      applyResult !== null ||
                      preview.totals.create === 0 ||
                      blockingReasons.length > 0
                    }
                    className="mt-4 min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {status === "applying"
                      ? "Importing..."
                      : applyResult
                        ? "Imported"
                        : blockingReasons.length > 0
                          ? "Import blocked"
                          : `Import ${preview.totals.create} product${
                              preview.totals.create === 1 ? "" : "s"
                            }`}
                  </button>
                ) : allSkusAlreadyExist ? (
                  <p className="mt-3 text-sm text-stone-600">
                    All SKUs in this file already exist. There are no new
                    products to import.
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-red-700">
                    No valid products can be imported from this file. Fix the
                    row problems and preview again.
                  </p>
                )}

                {applyResult ? (
                  <div className="mt-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                    <p className="font-medium">
                      Import finished: {applyResult.created} created,{" "}
                      {applyResult.skipped} skipped, {applyResult.errors}{" "}
                      problem rows skipped.
                    </p>
                    {applyResult.pending_images > 0 ? (
                      <p className="mt-1">
                        {applyResult.pending_images} product
                        {applyResult.pending_images === 1 ? "" : "s"} with
                        supplier photos will download in the background.
                      </p>
                    ) : null}
                    <Link
                      href="/admin/products"
                      className="mt-2 inline-flex min-h-11 items-center font-medium underline underline-offset-2"
                    >
                      View products
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}

            {preview || photoFetchJob ? (
              <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-4">
                <div className="max-w-2xl">
                  <h3 className="text-base font-semibold text-stone-900">
                    Fetch supplier photos
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-stone-600">
                    Reads the product pages listed in this file, one page at a
                    time with a short pause between pages. Products are
                    matched by exact SKU. Photos are added only when the page
                    model matches the SKU and the product has no photos yet.
                  </p>
                </div>

                {preview ? (
                  <>
                    <label className="mt-3 flex items-start gap-2 text-sm text-stone-800">
                      <input
                        type="checkbox"
                        checked={photoFetchFillDescription}
                        onChange={(event) =>
                          setPhotoFetchFillDescription(
                            event.target.checked,
                          )
                        }
                        disabled={
                          photoFetchStarting || photoFetchRunning
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <span>
                        Fill empty descriptions from the product page
                      </span>
                    </label>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void startPhotoFetch()}
                        disabled={!photoFetchCanStart}
                        className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-800 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {photoFetchStarting
                          ? "Starting..."
                          : "Fetch photos"}
                      </button>
                      {photoFetchNeedsImport ? (
                        <p className="text-sm text-stone-600">
                          Import the new products first so they can receive
                          supplier photos.
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : null}

                {photoFetchError ? (
                  <p
                    role="alert"
                    className="mt-3 text-sm text-red-700"
                  >
                    {photoFetchError}
                  </p>
                ) : null}

                {photoFetchJob ? (
                  <div
                    className="mt-4 rounded-lg border border-stone-200 bg-white p-3"
                    aria-live="polite"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-stone-900">
                          {photoFetchStatusLabel(photoFetchJob)}
                        </p>
                        <p className="mt-1 break-words text-sm text-stone-600">
                          {photoFetchProcessed} of {photoFetchTotal} products
                          checked ·{" "}
                          {plural(
                            photoFetchJob.images_added,
                            "photo",
                          )}{" "}
                          added ·{" "}
                          {plural(
                            photoFetchJob.done_items,
                            "product",
                          )}{" "}
                          updated · {photoFetchJob.already_done_items} already
                          done · {photoFetchJob.skipped_items} skipped ·{" "}
                          {photoFetchJob.failed_items} failed
                        </p>
                        {photoFetchJob.fill_description ? (
                          <p className="mt-1 text-sm text-stone-600">
                            {plural(
                              photoFetchJob.descriptions_filled,
                              "empty description",
                            )}{" "}
                            filled.
                          </p>
                        ) : null}
                        {photoFetchJob.last_error ? (
                          <p
                            role="alert"
                            className="mt-1 break-words text-sm text-red-700"
                          >
                            {photoFetchJob.last_error}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {photoFetchRunning ? (
                          <button
                            type="button"
                            onClick={() => void cancelPhotoFetch()}
                            disabled={photoFetchCancelling}
                            className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {photoFetchCancelling
                              ? "Cancelling..."
                              : "Cancel"}
                          </button>
                        ) : null}
                        {photoFetchJob.failed_items > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadPhotoFetchFailed()
                            }
                            disabled={photoFetchDownloading}
                            className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {photoFetchDownloading
                              ? "Preparing..."
                              : "Download failed list (CSV)"}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-stone-200"
                      role="progressbar"
                      aria-label="Photo fetch progress"
                      aria-valuemin={0}
                      aria-valuemax={photoFetchTotal}
                      aria-valuenow={photoFetchProcessed}
                    >
                      <div
                        className="h-full bg-stone-900 transition-[width] duration-300 motion-reduce:transition-none"
                        style={{ width: `${photoFetchPercent}%` }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <h2 className="text-lg font-semibold text-stone-900">
              5. Save this mapping
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              A saved profile is preselected automatically when a later file
              has the same columns.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                placeholder="Supplier profile name"
                aria-label="Supplier profile name"
                className={`${inputClass} sm:max-w-xs`}
              />
              <button
                type="button"
                onClick={() => void saveProfile()}
                disabled={
                  !profileName.trim() ||
                  profileBusy ||
                  !canContinue
                }
                className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {profileBusy ? "Saving..." : "Save profile"}
              </button>
            </div>

            {profiles.length > 0 ? (
              <ul className="mt-4 space-y-2">
                {profiles.map((profile) => (
                  <li
                    key={profile.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 p-2"
                  >
                    <span className="min-w-0 break-words text-sm text-stone-800">
                      {profile.name}
                    </span>
                    <span className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRenameProfile(profile);
                          setRenameValue(profile.name);
                        }}
                        className="min-h-11 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteProfile(profile)}
                        className="min-h-11 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Delete
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </>
      ) : null}

      <AdminDialog
        open={renameProfile !== null}
        onClose={() => setRenameProfile(null)}
        title="Rename profile"
        maxWidth={448}
        footer={
          <>
            <button
              type="button"
              onClick={() => setRenameProfile(null)}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirmRename()}
              disabled={!renameValue.trim()}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-50"
            >
              Save name
            </button>
          </>
        }
      >
        <label className="block text-sm font-medium text-stone-700">
          Profile name
          <input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            className={`${inputClass} mt-1`}
          />
        </label>
      </AdminDialog>

      <ConfirmDialog
        open={confirmImportOpen}
        title={`Import ${
          preview?.totals.create ?? 0
        } product${(preview?.totals.create ?? 0) === 1 ? "" : "s"}?`}
        description={
          preview
            ? `${preview.totals.create} product${
                preview.totals.create === 1 ? "" : "s"
              } will be created as unpublished drafts under the chosen supplier.${
                preview.totals.error > 0
                  ? ` ${preview.totals.error} row${
                      preview.totals.error === 1 ? "" : "s"
                    } with problems will be skipped.`
                  : ""
              }`
            : ""
        }
        confirmLabel="Confirm import"
        confirmTone="primary"
        busy={status === "applying"}
        onConfirm={() => void applyImport()}
        onCancel={() => setConfirmImportOpen(false)}
      />

      <ConfirmDialog
        open={deleteProfile !== null}
        title="Delete profile"
        description={`Delete the "${deleteProfile?.name ?? ""}" mapping profile? This does not change imported products.`}
        confirmLabel="Delete profile"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteProfile(null)}
      />
    </div>
  );
}
