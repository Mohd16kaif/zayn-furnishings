"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";
import {
  AdminApiError,
  adminFetch,
  adminUpload,
  type AdminBulkPhotoAttachResponse,
  type AdminBulkPhotoPreview,
  type AdminBulkPhotoPreviewFile,
} from "@/lib/adminApi";
import { buildBulkPhotoBatches } from "@/lib/bulkPhotoUpload";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const MAX_PREVIEW_FILES = 5000;
const BATCH_PROGRESS_LABEL = "Uploading";

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError || error instanceof Error) {
    return error.message;
  }

  return fallback;
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function plural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

type Outcome = {
  status: "attached" | "error";
  message: string | null;
};

function badgeClassForOutcome(
  file: AdminBulkPhotoPreviewFile,
  outcome: Outcome | undefined,
): { label: string; className: string } {
  if (outcome?.status === "attached") {
    return {
      label: "Attached",
      className: "bg-green-100 text-green-800",
    };
  }

  if (outcome?.status === "error") {
    return {
      label: "Not attached",
      className: "bg-red-100 text-red-800",
    };
  }

  if (file.status === "matched") {
    return {
      label: "Ready",
      className: "bg-stone-100 text-stone-700",
    };
  }

  return {
    label: "Unmatched",
    className: "bg-amber-100 text-amber-900",
  };
}

export function BulkPhotoUploadClient() {
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<AdminBulkPhotoPreview | null>(
    null,
  );
  const [previewStatus, setPreviewStatus] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<
    "idle" | "uploading" | "done"
  >("idle");
  const [progress, setProgress] = useState<{
    batch: number;
    totalBatches: number;
    doneFiles: number;
    totalFiles: number;
  } | null>(null);
  const [outcomes, setOutcomes] = useState<Record<number, Outcome>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const previewSeq = useRef(0);
  const inFlight = useInFlightGuard();
  const { toasts, showToast, dismissToast } = useAdminToast();

  const selectedBytes = useMemo(
    () => files.reduce((total, file) => total + file.size, 0),
    [files],
  );
  const matchedFiles = useMemo(
    () =>
      (preview?.files ?? [])
        .map((file, index) => ({ file, index }))
        .filter(({ file }) => file.status === "matched"),
    [preview],
  );
  const unmatchedFiles = useMemo(
    () =>
      (preview?.files ?? [])
        .map((file, index) => ({ file, index }))
        .filter(({ file }) => file.status !== "matched"),
    [preview],
  );
  const pendingMatched = useMemo(
    () =>
      matchedFiles.filter(
        ({ index }) => outcomes[index] === undefined,
      ),
    [matchedFiles, outcomes],
  );
  const pendingProductCount = useMemo(
    () =>
      new Set(
        pendingMatched
          .map(({ file }) => file.product_id)
          .filter((id): id is string => Boolean(id)),
      ).size,
    [pendingMatched],
  );
  const attachedCount = useMemo(
    () =>
      Object.values(outcomes).filter(
        (outcome) => outcome.status === "attached",
      ).length,
    [outcomes],
  );
  const errorOutcomeCount = useMemo(
    () =>
      Object.values(outcomes).filter(
        (outcome) => outcome.status === "error",
      ).length,
    [outcomes],
  );
  const uploading = uploadStatus === "uploading";

  async function selectFiles(fileList: FileList | null) {
    const selected = Array.from(fileList ?? []);

    if (inputRef.current) {
      inputRef.current.value = "";
    }

    if (selected.length === 0) {
      return;
    }

    const seq = previewSeq.current + 1;
    previewSeq.current = seq;
    setFiles(selected);
    setPreview(null);
    setOutcomes({});
    setUploadStatus("idle");
    setProgress(null);
    setConfirmOpen(false);
    setError("");

    if (selected.length > MAX_PREVIEW_FILES) {
      setPreviewStatus("error");
      setError("Choose at most 5000 photos at a time.");
      return;
    }

    setPreviewStatus("loading");

    try {
      const data = await adminFetch<AdminBulkPhotoPreview>(
        "/admin/products/bulk-photos/preview",
        {
          method: "POST",
          json: {
            files: selected.map((file) => ({
              filename: file.name,
              size: file.size,
            })),
          },
        },
      );

      if (previewSeq.current !== seq) {
        return;
      }

      setPreview(data);
      setPreviewStatus("ready");
    } catch (previewError) {
      if (previewSeq.current !== seq) {
        return;
      }

      setError(
        errorMessage(previewError, "Could not preview the selected photos."),
      );
      setPreviewStatus("error");
    }
  }

  async function attachPhotos() {
    if (!preview || pendingMatched.length === 0 || uploading) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setConfirmOpen(false);
    setUploadStatus("uploading");
    setError("");

    const nextOutcomes: Record<number, Outcome> = { ...outcomes };
    const batches = buildBulkPhotoBatches(
      pendingMatched.map(({ file, index }) => ({
        productId: file.product_id,
        slot: file.slot,
        filename: file.filename,
        index,
      })),
    );
    let doneFiles = 0;

    try {
      for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
        const batch = batches[batchIndex];
        setProgress({
          batch: batchIndex + 1,
          totalBatches: batches.length,
          doneFiles,
          totalFiles: pendingMatched.length,
        });

        const form = new FormData();

        for (const item of batch) {
          const file = files[item.index];

          if (file) {
            form.append("files", file, file.name);
          }
        }

        try {
          const data = await adminUpload<AdminBulkPhotoAttachResponse>(
            "/admin/products/bulk-photos/attach",
            form,
          );

          batch.forEach((item, resultIndex) => {
            const result = data.results[resultIndex];

            if (!result) {
              nextOutcomes[item.index] = {
                status: "error",
                message:
                  "The server did not return a result for this photo.",
              };
              return;
            }

            if (result.status === "attached") {
              nextOutcomes[item.index] = {
                status: "attached",
                message: null,
              };
            } else {
              nextOutcomes[item.index] = {
                status: "error",
                message:
                  result.message ?? "This photo could not be attached.",
              };
            }
          });
        } catch (batchError) {
          const message = errorMessage(
            batchError,
            "This batch could not be uploaded.",
          );

          for (const item of batch) {
            nextOutcomes[item.index] = { status: "error", message };
          }
        }

        doneFiles += batch.length;
        setOutcomes({ ...nextOutcomes });
        setProgress({
          batch: batchIndex + 1,
          totalBatches: batches.length,
          doneFiles,
          totalFiles: pendingMatched.length,
        });
      }

      setUploadStatus("done");
      const attached = Object.values(nextOutcomes).filter(
        (outcome) => outcome.status === "attached",
      ).length;
      const failed = Object.values(nextOutcomes).filter(
        (outcome) => outcome.status === "error",
      ).length;

      showToast(
        failed > 0 ? "error" : "success",
        failed > 0
          ? `Attached ${attached} photo${attached === 1 ? "" : "s"}; ${failed} could not be attached.`
          : `Attached ${plural(attached, "photo")}.`,
      );
    } catch (uploadError) {
      setError(
        errorMessage(
          uploadError,
          "The photo upload stopped. Please try again.",
        ),
      );
      setUploadStatus("idle");
    } finally {
      inFlight.end();
    }
  }

  return (
    <div>
      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
            Catalog
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Bulk photo upload
          </h1>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Choose many photos named by SKU, for example SKU.jpg and
            SKU_2.jpg. Preview which files match products, then attach them in
            batches.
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
          1. Choose photos
        </h2>
        <p className="mt-1 text-sm leading-6 text-stone-600">
          Use JPG, PNG or WebP files up to 8 MB each. Photos are matched to
          products by SKU; a trailing _2, _3 and so on attaches extra photos to
          the same SKU. Existing photos are never replaced — new photos are
          added after them, up to 10 photos per product.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Choose files
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(event) => void selectFiles(event.target.files)}
          />
          {files.length > 0 ? (
            <span className="min-w-0 break-words text-sm text-stone-600">
              {plural(files.length, "file")} selected (
              {formatBytes(selectedBytes)})
            </span>
          ) : null}
        </div>
        {previewStatus === "loading" ? (
          <p className="mt-3 text-sm text-stone-600" role="status">
            Checking files against product SKUs...
          </p>
        ) : null}
        {error ? (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      {preview ? (
        <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">
                2. Preview and attach
              </h2>
              <p className="mt-1 text-sm text-stone-600">
                {preview.matched_count} matched, {preview.unmatched_count}{" "}
                unmatched.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Matched
              </p>
              <p className="mt-1 text-xl font-semibold text-stone-900">
                {preview.matched_count}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Unmatched
              </p>
              <p className="mt-1 text-xl font-semibold text-stone-900">
                {preview.unmatched_count}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Attached
              </p>
              <p className="mt-1 text-xl font-semibold text-stone-900">
                {attachedCount}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Not attached
              </p>
              <p className="mt-1 text-xl font-semibold text-stone-900">
                {errorOutcomeCount}
              </p>
            </div>
          </div>

          {matchedFiles.length > 0 ? (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-stone-900">
                Matched files ({matchedFiles.length})
              </h3>
              <div className="mt-2 max-h-[420px] overflow-auto rounded-lg border border-stone-200">
                <table className="zf-admin-table w-full text-left text-sm">
                  <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">File</th>
                      <th className="px-3 py-2 font-medium">Product</th>
                      <th className="px-3 py-2 font-medium">SKU</th>
                      <th className="px-3 py-2 font-medium">Photos</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matchedFiles.map(({ file, index }) => {
                      const outcome = outcomes[index];
                      const badge = badgeClassForOutcome(file, outcome);

                      return (
                        <tr
                          key={`${index}-${file.filename}`}
                          className="border-t border-stone-100 align-top"
                        >
                          <td
                            className="break-words px-3 py-2 text-stone-800"
                            data-label="File"
                          >
                            {file.filename}
                          </td>
                          <td
                            className="break-words px-3 py-2 text-stone-800"
                            data-label="Product"
                          >
                            {file.product_name ?? "—"}
                          </td>
                          <td
                            className="break-words px-3 py-2 text-stone-600"
                            data-label="SKU"
                          >
                            {file.product_sku ?? "—"}
                          </td>
                          <td
                            className="px-3 py-2 text-stone-600"
                            data-label="Photos"
                          >
                            {file.existing_images === null
                              ? "—"
                              : `${file.existing_images} existing`}
                          </td>
                          <td
                            className="px-3 py-2"
                            data-label="Status"
                          >
                            <span
                              className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {outcome?.status === "error" &&
                            outcome.message ? (
                              <span className="mt-1 block break-words text-xs text-red-700">
                                {outcome.message}
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {unmatchedFiles.length > 0 ? (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-stone-900">
                Unmatched files ({unmatchedFiles.length})
              </h3>
              <div className="mt-2 max-h-[320px] overflow-auto rounded-lg border border-stone-200">
                <table className="zf-admin-table w-full text-left text-sm">
                  <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">File</th>
                      <th className="px-3 py-2 font-medium">Reason</th>
                      {unmatchedFiles.some(
                        ({ file }) => file.product_name,
                      ) ? (
                        <th className="px-3 py-2 font-medium">Product</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {unmatchedFiles.map(({ file, index }) => (
                      <tr
                        key={`${index}-${file.filename}`}
                        className="border-t border-stone-100 align-top"
                      >
                        <td
                          className="break-words px-3 py-2 text-stone-800"
                          data-label="File"
                        >
                          {file.filename}
                        </td>
                        <td
                          className="break-words px-3 py-2 text-stone-700"
                          data-label="Reason"
                        >
                          {outcomeMessage(outcomes[index], file) ?? "—"}
                        </td>
                        {unmatchedFiles.some(
                          ({ file: item }) => item.product_name,
                        ) ? (
                          <td
                            className="break-words px-3 py-2 text-stone-800"
                            data-label="Product"
                          >
                            {file.product_name ?? "—"}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {uploading && progress ? (
            <div className="mt-4" role="status">
              <p className="text-sm text-stone-700">
                {BATCH_PROGRESS_LABEL} batch {progress.batch} of{" "}
                {progress.totalBatches} ({progress.doneFiles} of{" "}
                {progress.totalFiles} photos sent)...
              </p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-200">
                <div
                  className="h-full rounded-full bg-stone-900 transition-[width]"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (progress.doneFiles /
                          Math.max(1, progress.totalFiles)) *
                          100,
                      ),
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          {uploadStatus === "done" ? (
            <p className="mt-4 rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
              Attached {plural(attachedCount, "photo")}
              {errorOutcomeCount > 0
                ? `; ${errorOutcomeCount} could not be attached.`
                : "."}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={uploading || pendingMatched.length === 0}
            className="mt-4 min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {uploading
              ? "Uploading..."
              : pendingMatched.length === 0
                ? matchedFiles.length === 0
                  ? "No matched photos"
                  : uploadStatus === "done"
                    ? "Upload finished"
                    : "Photos attached"
                : `Attach ${plural(pendingMatched.length, "photo")}`}
          </button>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        title={`Attach ${plural(pendingMatched.length, "photo")}?`}
        description={`${plural(
          pendingMatched.length,
          "photo",
        )} will be added to ${plural(
          pendingProductCount,
          "product",
        )}. Existing photos are kept; new photos are added after them.`}
        confirmLabel="Attach photos"
        confirmTone="primary"
        busy={uploading}
        onConfirm={() => void attachPhotos()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

function outcomeMessage(
  outcome: Outcome | undefined,
  file: AdminBulkPhotoPreviewFile,
): string | null {
  if (outcome?.message) {
    return outcome.message;
  }

  return file.message;
}
