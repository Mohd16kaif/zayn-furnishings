"use client";

import { useEffect, useState } from "react";
import {
  AdminApiError,
  adminFetch,
  type AdminImportFileOption,
  type AdminSupplier,
  type AdminSupplierDeleteMode,
  type AdminSupplierDeletePreview,
  type AdminSupplierDeleteResult,
} from "@/lib/adminApi";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const inputClass =
  "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500";
const labelClass =
  "block text-xs font-medium uppercase tracking-wide text-stone-500";

function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.fields) {
      const first = Object.values(error.fields)[0];

      if (first) {
        return first;
      }
    }

    return error.message;
  }

  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

export function SupplierDeleteDialog({
  open,
  suppliers,
  onClose,
  onChanged,
}: {
  open: boolean;
  suppliers: AdminSupplier[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [supplierId, setSupplierId] = useState("");
  const [mode, setMode] = useState<AdminSupplierDeleteMode>("all");
  const [files, setFiles] = useState<AdminImportFileOption[]>([]);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] =
    useState<AdminSupplierDeletePreview | null>(null);
  const [confirmationName, setConfirmationName] = useState("");
  const [code, setCode] = useState("");
  const [result, setResult] = useState<AdminSupplierDeleteResult | null>(
    null,
  );
  const [error, setError] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useInFlightGuard();

  useEffect(() => {
    if (!open || !supplierId) {
      return;
    }

    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();

      try {
        const data = await adminFetch<{ files: AdminImportFileOption[] }>(
          `/admin/products/import-files?supplier_id=${encodeURIComponent(
            supplierId,
          )}`,
        );

        if (!cancelled) {
          setFiles(data.files);
        }
      } catch {
        if (!cancelled) {
          setFiles([]);
        }
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [open, supplierId]);

  function resetPreview() {
    setPreview(null);
    setConfirmationName("");
    setCode("");
    setError("");
    setResult(null);
  }

  async function runPreview() {
    if (!supplierId || (mode === "file" && !fileName) || previewBusy) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setPreviewBusy(true);
    setError("");
    setResult(null);

    try {
      const data = await adminFetch<AdminSupplierDeletePreview>(
        "/admin/products/supplier-delete/preview",
        {
          method: "POST",
          json: {
            supplier_id: supplierId,
            mode,
            ...(mode === "file" ? { file_name: fileName } : {}),
          },
        },
      );
      setPreview(data);
      setConfirmationName("");
      setCode("");
    } catch (previewError) {
      setError(errorMessage(previewError));
    } finally {
      inFlight.end();
      setPreviewBusy(false);
    }
  }

  async function executeDelete() {
    if (!preview || busy) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const data = await adminFetch<AdminSupplierDeleteResult>(
        "/admin/products/supplier-delete",
        {
          method: "POST",
          json: {
            supplier_id: preview.supplier_id,
            mode: preview.mode,
            ...(preview.mode === "file"
              ? { file_name: fileName }
              : {}),
            supplier_name: confirmationName,
            code,
          },
        },
      );
      setResult(data);
      setPreview(null);
      setConfirmationName("");
      setCode("");
      onChanged();
    } catch (deleteError) {
      setError(errorMessage(deleteError));
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  const canDelete = Boolean(
    preview &&
      preview.counts.matched > 0 &&
      confirmationName.trim().length > 0 &&
      /^\d{6}$/.test(code.trim()) &&
      !busy,
  );

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      title="Delete products by supplier"
      maxWidth={640}
      canClose={!busy}
      footer={
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Close
        </button>
      }
    >
      <p className="text-sm leading-6 text-stone-600">
        Choose a supplier and remove either one import file or all products.
        Products that appear in any order are unpublished instead of deleted,
        so order history stays intact. Shared photo files are kept.
      </p>

      {result ? (
        <div className="mt-4 space-y-4">
          <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-4 text-sm text-green-900">
            <p className="font-medium">Supplier cleanup finished</p>
            <p className="mt-1">
              Deleted {result.deleted_count} product
              {result.deleted_count === 1 ? "" : "s"}; unpublished{" "}
              {result.unpublished_count} product
              {result.unpublished_count === 1 ? "" : "s"} that appeared in
              orders; removed {result.counts.removed_photo_rows} photo row
              {result.counts.removed_photo_rows === 1 ? "" : "s"} and{" "}
              {result.counts.removed_files} file
              {result.counts.removed_files === 1 ? "" : "s"}.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-stone-800">
              <span className={labelClass}>Supplier</span>
              <select
                id="supplier-delete-supplier"
                value={supplierId}
                onChange={(event) => {
                  setSupplierId(event.target.value);
                  setFileName("");
                  setFiles([]);
                  resetPreview();
                }}
                disabled={busy || previewBusy}
                className={inputClass}
              >
                <option value="">Choose a supplier</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm text-stone-800">
              <span className={labelClass}>What to remove</span>
              <select
                id="supplier-delete-mode"
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value as AdminSupplierDeleteMode);
                  setFileName("");
                  resetPreview();
                }}
                disabled={busy || previewBusy}
                className={inputClass}
              >
                <option value="all">All products</option>
                <option value="file">One import file</option>
              </select>
            </label>
          </div>

          {mode === "file" ? (
            <label className="block text-sm text-stone-800">
              <span className={labelClass}>Import file</span>
              <select
                id="supplier-delete-file"
                value={fileName}
                onChange={(event) => {
                  setFileName(event.target.value);
                  resetPreview();
                }}
                disabled={busy || previewBusy || !supplierId}
                className={inputClass}
              >
                <option value="">Choose an import file</option>
                {files.map((file) => (
                  <option key={file.value} value={file.value}>
                    {file.label} ({file.count})
                  </option>
                ))}
              </select>
              {supplierId && files.length === 0 ? (
                <p className="mt-1 text-xs text-stone-500">
                  No import files found for this supplier.
                </p>
              ) : null}
            </label>
          ) : null}

          <div>
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={
                !supplierId ||
                (mode === "file" && !fileName) ||
                previewBusy ||
                busy
              }
              className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {previewBusy ? "Checking..." : "Preview deletion"}
            </button>
          </div>

          {preview ? (
            <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
              <p className="font-medium text-stone-900">
                {preview.supplier_name}
                {preview.file_name ? ` · ${preview.file_name}` : " · All products"}
              </p>
              <p className="mt-2">
                {preview.counts.matched} matching product
                {preview.counts.matched === 1 ? "" : "s"}:{" "}
                {preview.counts.will_delete} will be deleted,{" "}
                {preview.counts.will_unpublish} will be unpublished because
                they appear in orders. {preview.counts.photos} photo row
                {preview.counts.photos === 1 ? "" : "s"} will be removed;
                files shared with other products are kept.
              </p>
            </div>
          ) : null}

          {preview && preview.counts.matched > 0 ? (
            <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-sm text-red-900">
                Type the supplier name <strong>{preview.supplier_name}</strong>{" "}
                and your current 6-digit authenticator code to confirm.
              </p>
              <label className="block text-sm text-stone-800">
                <span className={labelClass}>
                  Type the supplier name to confirm
                </span>
                <input
                  id="supplier-delete-confirm-name"
                  type="text"
                  value={confirmationName}
                  onChange={(event) =>
                    setConfirmationName(event.target.value)
                  }
                  disabled={busy}
                  autoComplete="off"
                  className={inputClass}
                />
              </label>
              <label className="block text-sm text-stone-800">
                <span className={labelClass}>
                  Current authenticator code
                </span>
                <input
                  id="supplier-delete-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  disabled={busy}
                  autoComplete="one-time-code"
                  className={inputClass}
                />
              </label>
              <button
                type="button"
                onClick={() => void executeDelete()}
                disabled={!canDelete}
                className="min-h-11 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy
                  ? "Deleting..."
                  : `Delete ${preview.counts.will_delete} and unpublish ${preview.counts.will_unpublish}`}
              </button>
            </div>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}
    </AdminDialog>
  );
}
