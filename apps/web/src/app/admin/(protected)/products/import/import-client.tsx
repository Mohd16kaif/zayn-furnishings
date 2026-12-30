"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  PRODUCT_IMPORT_COLUMN_DEFINITION,
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_BYTES,
  PRODUCT_IMPORT_MAX_ROWS,
} from "@zayn/shared";
import {
  AdminApiError,
  adminFetch,
  adminUpload,
  type AdminProductImportPreview,
  type AdminProductImportResult,
  type AdminProductImportRow,
  type AdminProductImportRowStatus,
  type AdminSupplier,
} from "@/lib/adminApi";
import { AdminDialog } from "@/components/admin/admin-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

const NEW_SUPPLIER = "__new__";
const TEMPLATE_FILENAME = "product-import-template.csv";
const TEMPLATE_HEADER = PRODUCT_IMPORT_COLUMNS.join(",");
const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(
  `${TEMPLATE_HEADER}\r\n`,
)}`;

const REQUIRED_COLUMNS = PRODUCT_IMPORT_COLUMN_DEFINITION.filter(
  (column) => column.required,
).map((column) => column.name);
const OPTIONAL_COLUMNS = PRODUCT_IMPORT_COLUMN_DEFINITION.filter(
  (column) => !column.required,
).map((column) => column.name);

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kilobytes = bytes / 1024;

  if (kilobytes < 1024) {
    return `${kilobytes.toFixed(kilobytes < 10 ? 1 : 0)} KB`;
  }

  return `${(kilobytes / 1024).toFixed(1)} MB`;
}

function validateFile(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return "Choose a file ending in .csv.";
  }

  if (file.size === 0) {
    return "The CSV file is empty.";
  }

  if (file.size > PRODUCT_IMPORT_MAX_BYTES) {
    return "The CSV must be 5 MB or smaller.";
  }

  return null;
}

function rowBadgeClass(status: AdminProductImportRowStatus): string {
  if (status === "create") {
    return "bg-green-100 text-green-800";
  }

  if (status === "error") {
    return "bg-red-100 text-red-800";
  }

  return "bg-stone-200 text-stone-700";
}

function rowStatusLabel(status: AdminProductImportRowStatus): string {
  if (status === "create") {
    return "Will create";
  }

  if (status === "error") {
    return "Error";
  }

  return "Skipped (existing SKU)";
}

function rowKey(row: AdminProductImportRow): string {
  return `${row.line}-${row.sku}`;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError) {
    if (error.status === 413) {
      return "The CSV must be 5 MB or smaller.";
    }

    if (error.status === 403) {
      return "Only the owner can import products.";
    }

    return error.message;
  }

  return error instanceof Error ? error.message : fallback;
}

function countLabel(count: number, word: string): string {
  return `${count} ${count === 1 ? word : `${word}s`}`;
}

export function ImportProductsClient() {
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [newSupplierName, setNewSupplierName] = useState("");
  const [supplierError, setSupplierError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<AdminProductImportPreview | null>(
    null,
  );
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [result, setResult] = useState<AdminProductImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const confirmDescriptionId = useId();
  const { toasts, showToast, dismissToast } = useAdminToast();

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
    } catch (error) {
      setSupplierError(
        errorMessage(error, "Could not add the supplier. Please try again."),
      );
      return null;
    }
  }

  function resetPreview() {
    setPreview(null);
    setPreviewError("");
    setApplyError("");
    setErrorsOnly(false);
    setShowAll(false);
    setConfirmOpen(false);
  }

  function selectFile(next: File) {
    const error = validateFile(next);

    resetPreview();
    setResult(null);

    if (error) {
      setFile(null);
      setFileError(error);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      return;
    }

    setFileError("");
    setFile(next);
  }

  function clearFile() {
    setFile(null);
    setFileError("");
    setResult(null);
    resetPreview();

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleFileInput(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0];

    if (next) {
      selectFile(next);
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);

    const next = event.dataTransfer.files?.[0];

    if (next) {
      selectFile(next);
    }
  }

  async function handlePreview() {
    if (!file || previewing || applying) {
      return;
    }

    const resolvedSupplierId = await ensureSupplier();

    if (!resolvedSupplierId) {
      return;
    }

    setPreviewing(true);
    setPreview(null);
    setPreviewError("");
    setApplyError("");
    setResult(null);
    setErrorsOnly(false);
    setShowAll(false);

    const form = new FormData();
    form.append("file", file);
    form.append("supplier_id", resolvedSupplierId);

    try {
      const data = await adminUpload<AdminProductImportPreview>(
        "/admin/products/import/preview",
        form,
      );

      setPreview(data);
    } catch (error) {
      setPreviewError(errorMessage(error, "Could not preview the file."));
    } finally {
      setPreviewing(false);
    }
  }

  async function handleApply() {
    if (!file || !preview || applying) {
      return;
    }

    setApplying(true);
    setApplyError("");

    const form = new FormData();
    form.append("file", file);
    form.append("preview_token", preview.preview_token);
    form.append("supplier_id", preview.supplier_id);

    try {
      const data = await adminUpload<AdminProductImportResult>(
        "/admin/products/import/apply",
        form,
      );

      setResult(data);
      setPreview(null);
      setConfirmOpen(false);
      showToast(
        "success",
        `Import finished: ${countLabel(data.created, "created")}, ${countLabel(
          data.skipped,
          "skipped",
        )}, ${countLabel(data.errors, "error")}.`,
      );
    } catch (error) {
      setConfirmOpen(false);

      if (error instanceof AdminApiError && error.status === 409) {
        setApplyError(
          /expired/i.test(error.message)
            ? "The preview expired. Choose Preview again."
            : "The preview is no longer valid. Choose Preview again.",
        );
        setPreview(null);
      } else {
        setApplyError(
          errorMessage(error, "Could not import the file. Please try again."),
        );
      }
    } finally {
      setApplying(false);
    }
  }

  const blocking = preview?.totals.blocking ?? preview?.totals.error ?? 0;
  const hasSupplierChoice = Boolean(
    (supplierId && supplierId !== NEW_SUPPLIER) ||
      (supplierId === NEW_SUPPLIER && newSupplierName.trim()),
  );
  const canImport = Boolean(
    preview && file && !previewing && !applying && blocking === 0,
  );
  const filteredRows = preview
    ? errorsOnly
      ? preview.rows.filter((row) => row.status === "error")
      : preview.rows
    : [];
  const visibleRows = showAll ? filteredRows : filteredRows.slice(0, 50);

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
            Upload a CSV to create new products as drafts. The file must be
            UTF-8 with a header row, up to{" "}
            {formatBytes(PRODUCT_IMPORT_MAX_BYTES)} and{" "}
            {PRODUCT_IMPORT_MAX_ROWS} product rows.
          </p>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Required columns:{" "}
            <span className="break-words font-mono text-xs text-stone-800">
              {REQUIRED_COLUMNS.join(", ")}
            </span>
            . Optional columns:{" "}
            <span className="break-words font-mono text-xs text-stone-800">
              {OPTIONAL_COLUMNS.join(", ")}
            </span>
            . Existing SKUs are never changed.
          </p>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Description up to 5,000 characters. Price in dollars, for example
            404 or 404.00. Separate key features with a pipe (|) for up to 8
            features. Image URLs must be https and separated with a pipe (|),
            up to 4. Assembly required is yes or no.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/products/import/flexible"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Use flexible supplier mapping
          </Link>
          <a
            href={TEMPLATE_HREF}
            download={TEMPLATE_FILENAME}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Download CSV template
          </a>
          <Link
            href="/admin/products"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Back to Products
          </Link>
        </div>
      </div>

      {result ? (
        <section
          data-testid="import-result"
          className="mt-6 rounded-2xl border border-green-200 bg-green-50 p-4 shadow-sm"
        >
          <h2 className="text-lg font-semibold text-green-900">
            Import finished
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-green-200 bg-white p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Created
              </p>
              <p
                data-testid="import-result-created"
                className="mt-1 text-2xl font-semibold text-stone-900"
              >
                {result.created}
              </p>
            </div>
            <div className="rounded-xl border border-green-200 bg-white p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Skipped
              </p>
              <p
                data-testid="import-result-skipped"
                className="mt-1 text-2xl font-semibold text-stone-900"
              >
                {result.skipped}
              </p>
            </div>
            <div className="rounded-xl border border-green-200 bg-white p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Errors
              </p>
              <p
                data-testid="import-result-errors"
                className="mt-1 text-2xl font-semibold text-stone-900"
              >
                {result.errors}
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-6 text-stone-700">
            These products are drafts.{" "}
            <Link
              href="/admin/products?price_needed=true"
              className="font-medium text-stone-900 underline underline-offset-2"
            >
              View products that need a price
            </Link>
            .
          </p>
          {result.pending_images > 0 ? (
            <p className="mt-2 text-sm leading-6 text-stone-700">
              {result.pending_images} product
              {result.pending_images === 1 ? "" : "s"} with supplier photos
              will download in the background.{" "}
              <Link
                href="/admin/products"
                className="font-medium text-stone-900 underline underline-offset-2"
              >
                Track progress on Products
              </Link>
              .
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-stone-900">
          1. Choose a supplier and CSV file
        </h2>
        <div className="mt-4 max-w-md">
          <label
            htmlFor="product-import-supplier"
            className="block text-xs font-medium uppercase tracking-wide text-stone-500"
          >
            Supplier
          </label>
          <select
            id="product-import-supplier"
            value={supplierId}
            onChange={(event) => {
              setSupplierId(event.target.value);
              setSupplierError("");
              resetPreview();
              setResult(null);
            }}
            disabled={previewing || applying}
            className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500"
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
                resetPreview();
                setResult(null);
              }}
              maxLength={120}
              disabled={previewing || applying}
              placeholder="New supplier name"
              aria-label="New supplier name"
              className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500"
            />
          ) : null}
          {supplierError ? (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {supplierError}
            </p>
          ) : null}
        </div>
        <div
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setDragging(false);
          }}
          onDrop={handleDrop}
          className={`mt-4 rounded-xl border-2 border-dashed p-6 text-center transition ${
            dragging
              ? "border-stone-900 bg-stone-50"
              : "border-stone-300 bg-white"
          }`}
        >
          <p className="text-sm text-stone-600">
            Drag and drop a CSV here, or choose it from your computer.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-3 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Choose CSV file
          </button>
          <input
            id="product-import-file"
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileInput}
            className="sr-only"
          />
        </div>

        {file ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-medium text-stone-900">
                {file.name}
              </p>
              <p className="text-xs text-stone-500">
                {formatBytes(file.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={clearFile}
              disabled={previewing || applying}
              className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Remove file
            </button>
          </div>
        ) : null}

        {fileError ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {fileError}
          </p>
        ) : null}
      </section>

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-stone-900">
          2. Preview the file
        </h2>
        <p className="mt-2 text-sm leading-6 text-stone-600">
          The preview checks every row without saving anything. Errors must be
          fixed before the file can be imported.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handlePreview()}
            disabled={!file || !hasSupplierChoice || previewing || applying}
            className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {previewing ? "Previewing..." : "Preview"}
          </button>
          <p aria-live="polite" className="text-sm text-stone-500">
            {previewing ? "Checking the file..." : ""}
          </p>
        </div>

        {previewError ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {previewError}
          </p>
        ) : null}

        {preview ? (
          <div className="mt-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Will create
                </p>
                <p
                  data-testid="import-count-create"
                  className="mt-1 text-2xl font-semibold text-green-700"
                >
                  {preview.totals.create}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Skipped (existing SKU)
                </p>
                <p
                  data-testid="import-count-skip"
                  className="mt-1 text-2xl font-semibold text-stone-700"
                >
                  {preview.totals.skip_existing_sku}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Errors
                </p>
                <p
                  data-testid="import-count-error"
                  className="mt-1 text-2xl font-semibold text-red-700"
                >
                  {preview.totals.error}
                </p>
              </div>
            </div>

            {preview.warnings.length > 0 ? (
              <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-amber-800">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm text-stone-800">
                <input
                  type="checkbox"
                  checked={errorsOnly}
                  onChange={(event) => {
                    setErrorsOnly(event.target.checked);
                    setShowAll(false);
                  }}
                  className="h-4 w-4 rounded border-stone-300"
                />
                Errors only
              </label>
              <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
                <span>
                  Showing {visibleRows.length} of {filteredRows.length} rows
                </span>
                {!showAll && filteredRows.length > 50 ? (
                  <button
                    type="button"
                    onClick={() => setShowAll(true)}
                    className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Show all {filteredRows.length} rows
                  </button>
                ) : null}
              </div>
            </div>

            {visibleRows.length > 0 ? (
              <div className="zf-admin-table-wrap mt-4 overflow-x-auto rounded-lg border border-stone-200">
                <table className="zf-admin-table w-full table-fixed text-left text-sm">
                  <colgroup>
                    <col className="w-[8%]" />
                    <col className="w-[22%]" />
                    <col className="w-[30%]" />
                    <col className="w-[16%]" />
                    <col className="w-[24%]" />
                  </colgroup>
                  <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-3 py-3 font-medium">Line</th>
                      <th className="px-3 py-3 font-medium">SKU</th>
                      <th className="px-3 py-3 font-medium">Name</th>
                      <th className="px-3 py-3 font-medium">Status</th>
                      <th className="px-3 py-3 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr
                        key={rowKey(row)}
                        className="border-t border-stone-100 align-top"
                      >
                        <td className="px-3 py-3 text-stone-600" data-label="Line">
                          {row.line}
                        </td>
                        <td
                          className="break-words px-3 py-3 text-stone-800"
                          data-label="SKU"
                        >
                          {row.sku || "—"}
                        </td>
                        <td className="px-3 py-3" data-label="Name">
                          <p className="break-words text-stone-800">
                            {row.name || "—"}
                          </p>
                          {row.warnings.length > 0 ? (
                            <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-amber-800">
                              {row.warnings.map((warning) => (
                                <li key={warning}>{warning}</li>
                              ))}
                            </ul>
                          ) : null}
                        </td>
                        <td className="px-3 py-3" data-label="Status">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${rowBadgeClass(
                              row.status,
                            )}`}
                          >
                            {rowStatusLabel(row.status)}
                          </span>
                        </td>
                        <td
                          className="break-words px-3 py-3 text-stone-700"
                          data-label="Reason"
                        >
                          {row.reason ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-4 text-sm text-stone-500">
                No error rows in this file.
              </p>
            )}
          </div>
        ) : previewing ? null : (
          <p className="mt-3 text-sm text-stone-500">
            Choose a valid file to preview it.
          </p>
        )}
      </section>

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-stone-900">
          3. Import the drafts
        </h2>
        <p className="mt-2 text-sm leading-6 text-stone-600">
          Only rows marked &quot;Will create&quot; are imported. Products are
          created as drafts and stay hidden until you publish them. Publishing
          needs a price of at least $1.00.
        </p>
        {preview && blocking > 0 ? (
          <p className="mt-2 text-sm text-amber-800">
            Fix the error rows and choose the file again before importing.
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={!canImport}
            className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {applying ? "Importing..." : "Import drafts"}
          </button>
          {!preview ? (
            <p className="text-sm text-stone-500">
              Run a preview to enable importing.
            </p>
          ) : null}
          {!hasSupplierChoice ? (
            <p className="text-sm text-stone-500">
              Choose or add a supplier above to preview.
            </p>
          ) : null}
        </div>

        {applyError ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {applyError}
          </p>
        ) : null}
      </section>

      <AdminDialog
        open={confirmOpen}
        onClose={() => {
          if (!applying) {
            setConfirmOpen(false);
          }
        }}
        canClose={!applying}
        title="Import these products?"
        descriptionId={confirmDescriptionId}
        maxWidth={520}
        footer={
          <>
            <button
              type="button"
              data-autofocus
              onClick={() => setConfirmOpen(false)}
              disabled={applying}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleApply()}
              disabled={applying}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {applying ? "Importing..." : "Confirm import"}
            </button>
          </>
        }
      >
        <div
          id={confirmDescriptionId}
          className="text-sm leading-6 text-stone-600"
        >
          <ul className="space-y-1">
            <li>
              Supplier:{" "}
              <span className="font-semibold text-stone-900">
                {preview?.supplier_name ?? ""}
              </span>
            </li>
            <li>
              Will create:{" "}
              <span className="font-semibold text-stone-900">
                {preview?.totals.create ?? 0}
              </span>
            </li>
            <li>
              Skipped (existing SKU):{" "}
              <span className="font-semibold text-stone-900">
                {preview?.totals.skip_existing_sku ?? 0}
              </span>
            </li>
            <li>
              Errors:{" "}
              <span className="font-semibold text-stone-900">
                {preview?.totals.error ?? 0}
              </span>
            </li>
          </ul>
          <p className="mt-3">
            These are created as drafts. Nothing goes live until you publish.
          </p>
          <p className="mt-3">Existing SKUs are never changed.</p>
        </div>
      </AdminDialog>
    </div>
  );
}
