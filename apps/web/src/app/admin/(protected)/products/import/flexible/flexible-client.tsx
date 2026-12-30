"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AUTO_COFFEE_END,
  AUTO_COFFEE_END_LABEL,
  FLEXIBLE_IMPORT_MAX_BYTES,
  FLEXIBLE_TARGET_FIELDS,
  FLEXIBLE_TARGET_LABELS,
  parseCostMultiplier,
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
} from "@/lib/adminApi";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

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
};

type FlexibleAnalyzeResponse = FlexibleAnalysis & {
  exact_profile: FlexibleProfile | null;
  closest_profile: {
    profile: FlexibleProfile;
    matched_headers: number;
    new_headers: string[];
  } | null;
};

type FlexiblePreview = {
  rows: AdminProductImportRow[];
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
  priceMode: "selling" | "cost";
  costMultiplier: string | null;
  rowsWithoutPrice: number;
  rowsWithoutImage: number;
  rowsWithoutCategory: number;
  sampleProducts: Array<{
    line: number;
    sku: string;
    name: string;
    priceCents: number;
    costCents: number | null;
    multiplier: string | null;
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

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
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
  const [applyResult, setApplyResult] =
    useState<FlexibleApplyResult | null>(null);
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

  const categoryBySlug = useMemo(() => {
    const map = new Map<string, string>();

    for (const category of analysis?.categories ?? []) {
      map.set(category.slug, category.name);
    }

    return map;
  }, [analysis]);

  const mapping = config?.columnMapping ?? {};
  const hasName = Object.values(mapping).includes("name");
  const hasSku = Object.values(mapping).includes("sku");
  const hasCategory = Object.values(mapping).includes("category");
  const multiplierResult =
    config?.options.priceMode === "cost"
      ? parseCostMultiplier(config.options.costMultiplier)
      : null;
  const pricingValid = !multiplierResult || multiplierResult.ok;
  const canContinue =
    hasName &&
    (hasSku || config?.options.useNameAsSku) &&
    pricingValid;
  const hasSupplierChoice = Boolean(
    (supplierId && supplierId !== NEW_SUPPLIER) ||
      (supplierId === NEW_SUPPLIER && newSupplierName.trim()),
  );

  function resetOutput(): void {
    setPreview(null);
    setApplyResult(null);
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

  async function analyzeFile(next: File): Promise<void> {
    setStatus("analyzing");
    setError("");

    try {
      const form = new FormData();
      form.append("file", next);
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

      if (data.exact_profile) {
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

    setConfig({
      ...config,
      columnMapping: {
        ...config.columnMapping,
        [header]: target,
      },
    });
    setPreview(null);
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

  async function refreshCategories(): Promise<void> {
    if (!file || !config) {
      return;
    }

    setStatus("analyzing");
    setError("");

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("config", JSON.stringify(config));
      const data = await adminUpload<FlexibleAnalyzeResponse>(
        "/admin/products/import/flexible/analyze",
        form,
      );
      setAnalysis(data);
      setConfig({
        ...config,
        categoryMapping: data.defaultConfig.categoryMapping,
      });
      setPreview(null);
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
        `Import finished: ${data.created} created, ${data.skipped} skipped, ${data.errors} errors.`,
      );
    } catch (applyError) {
      setError(
        errorMessage(applyError, "Could not apply the import."),
      );
    } finally {
      setStatus("idle");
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

  return (
    <div>
      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
            Catalog
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Import supplier file
          </h1>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Upload any supplier file up to {formatBytes(FLEXIBLE_IMPORT_MAX_BYTES)} and
            5,000 rows. CSV and TSV text, XLSX workbooks and text-based PDF
            tables are read. Scanned PDFs are not supported.
          </p>
        </div>
        <Link
          href="/admin/products/import"
          className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
        >
          Use the standard template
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
                          isNew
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
                      Price column contains
                    </span>
                    <select
                      value={config.options.priceMode}
                      onChange={(event) =>
                        updateOptions({
                          priceMode: event.target.value as
                            | "selling"
                            | "cost",
                        })
                      }
                      className={`${inputClass} mt-1`}
                    >
                      <option value="selling">Selling price</option>
                      <option value="cost">Supplier cost</option>
                    </select>
                  </label>
                  {config.options.priceMode === "cost" ? (
                    <label className="block text-sm text-stone-800">
                      <span className="text-xs font-medium uppercase tracking-wide text-stone-500">
                        Cost multiplier (required)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={config.options.costMultiplier}
                        onChange={(event) =>
                          updateOptions({
                            costMultiplier: event.target.value,
                          })
                        }
                        placeholder="1.65"
                        aria-label="Cost multiplier"
                        aria-invalid={!pricingValid}
                        className={`${inputClass} mt-1`}
                      />
                      {!pricingValid && multiplierResult && !multiplierResult.ok ? (
                        <span role="alert" className="mt-1 block text-xs text-red-700">
                          {multiplierResult.reason}
                        </span>
                      ) : null}
                    </label>
                  ) : null}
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

          {showMapping && hasCategory ? (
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
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
                  {[
                    ["Rows read", preview.totals.rows],
                    ["New products", preview.totals.create],
                    ["Existing SKUs skipped", preview.totals.skip_existing_sku],
                    ["Rows with problems", preview.totals.error],
                    ["Without price", preview.rowsWithoutPrice],
                    ["Without image", preview.rowsWithoutImage],
                    ["Without category", preview.rowsWithoutCategory],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="rounded-xl border border-stone-200 bg-stone-50 p-3"
                    >
                      <p className="break-words text-xs font-medium uppercase tracking-wide text-stone-500">
                        {label}
                      </p>
                      <p className="mt-1 text-xl font-semibold text-stone-900">
                        {value}
                      </p>
                    </div>
                  ))}
                </div>

                {problemsHref ? (
                  <a
                    href={problemsHref}
                    download="import-problems.csv"
                    className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-stone-900 underline underline-offset-2"
                  >
                    Download row problems (CSV)
                  </a>
                ) : null}

                {problemRows.length > 0 ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm font-medium text-stone-700">
                      Show {problemRows.length} row problem
                      {problemRows.length === 1 ? "" : "s"}
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {problemRows.slice(0, 100).map((row) => (
                        <li
                          key={`${row.line}-${row.sku}`}
                          className="break-words rounded-lg border border-red-100 bg-red-50 p-2 text-sm text-red-800"
                        >
                          Row {row.line}: {row.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}

                {preview.totals.error === 0 ? (
                  <div className="mt-4">
                    <h3 className="text-sm font-semibold text-stone-900">
                      Sample products
                    </h3>
                    <div className="mt-2 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {preview.sampleProducts.map((sample) => (
                        <div
                          key={`${sample.line}-${sample.sku}`}
                          className="min-w-0 rounded-xl border border-stone-200 p-3"
                        >
                          <p className="break-words text-sm font-medium text-stone-900">
                            {sample.name || "(no name)"}
                          </p>
                          <p className="mt-1 break-words text-xs text-stone-500">
                            {sample.sku || "(no SKU)"}
                          </p>
                          <p className="mt-1 text-sm text-stone-700">
                            {sample.costCents !== null &&
                            sample.multiplier !== null
                              ? `Cost ${formatCents(
                                  sample.costCents,
                                )} · Multiplier ${
                                  sample.multiplier
                                } · Selling price ${formatCents(
                                  sample.priceCents,
                                )}`
                              : formatCents(sample.priceCents)}
                            {sample.categorySlug
                              ? ` · ${
                                  categoryBySlug.get(
                                    sample.categorySlug,
                                  ) ?? sample.categorySlug
                                }`
                              : " · No category"}
                          </p>
                          <p className="mt-1 text-xs text-stone-500">
                            {sample.imageUrls} image
                            {sample.imageUrls === 1 ? "" : "s"}
                          </p>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void applyImport()}
                      disabled={
                        status !== "idle" ||
                        applyResult !== null ||
                        preview.totals.create === 0
                      }
                      className="mt-4 min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {status === "applying"
                        ? "Importing..."
                        : applyResult
                          ? "Imported"
                          : `Import ${preview.totals.create} product${
                              preview.totals.create === 1 ? "" : "s"
                            }`}
                    </button>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-red-700">
                    Fix the row problems in the CSV and preview again before
                    importing.
                  </p>
                )}

                {applyResult ? (
                  <div className="mt-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                    <p className="font-medium">
                      Import finished: {applyResult.created} created,{" "}
                      {applyResult.skipped} skipped, {applyResult.errors}{" "}
                      errors.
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
