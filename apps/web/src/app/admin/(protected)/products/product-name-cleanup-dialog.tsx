"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AdminApiError,
  adminFetch,
  type AdminProductNameCleanupApplied,
  type AdminProductNameCleanupApplyRow,
  type AdminProductNameCleanupBatch,
  type AdminProductNameCleanupPreview,
  type AdminProductNameCleanupReviewGroup,
  type AdminProductNameCleanupRow,
  type AdminProductNameCleanupUndoResult,
  type AdminSupplier,
} from "@/lib/adminApi";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";

const fieldClass =
  "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10";

type RowEdit = {
  name: string;
  description: string;
  selected: boolean;
};

type UndoTarget = {
  id: string;
  supplier_name: string | null;
  item_count: number;
};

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

function plural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

function statusBadge(status: AdminProductNameCleanupRow["status"]) {
  if (status === "needs_review") {
    return "bg-amber-100 text-amber-900";
  }

  if (status === "change") {
    return "bg-green-100 text-green-800";
  }

  return "bg-stone-100 text-stone-600";
}

function statusLabel(status: AdminProductNameCleanupRow["status"]) {
  if (status === "needs_review") {
    return "Needs review";
  }

  if (status === "change") {
    return "Ready to apply";
  }

  return "No change";
}

function shouldShowDescription(row: AdminProductNameCleanupRow): boolean {
  return (
    row.old_description !== row.new_description ||
    row.review_issues.some((issue) => issue.startsWith("Description"))
  );
}

function reviewSummaryText(
  groups: AdminProductNameCleanupReviewGroup[],
): string {
  return [
    "Needs review:",
    ...groups.map(
      (group) =>
        `- ${group.reason} (${group.count}): ${group.examples
          .map((name) => `"${name}"`)
          .join(", ")}`,
    ),
  ].join("\n");
}

function CleanupRowCard({
  row,
  edit,
  onChange,
}: {
  row: AdminProductNameCleanupRow;
  edit: RowEdit;
  onChange: (next: RowEdit) => void;
}) {
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-stone-900">
            {row.sku ?? "No SKU"}
          </p>
          <p className="mt-0.5 text-xs text-stone-500">
            {row.old_name === row.new_name
              ? "No name change"
              : "Old name shown below"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadge(row.status)}`}
          >
            {statusLabel(row.status)}
          </span>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-stone-700">
            <input
              type="checkbox"
              checked={edit.selected}
              onChange={(event) =>
                onChange({ ...edit, selected: event.target.checked })
              }
              className="h-4 w-4"
            />
            Include
          </label>
        </div>
      </div>

      {row.review_issues.length > 0 ? (
        <ul className="mt-2 space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
          {row.review_issues.map((issue, index) => (
            <li key={`${issue}-${index}`} className="break-words">
              {issue}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
            Old name
          </p>
          <p className="mt-1 break-words rounded-md border border-stone-100 bg-stone-50 px-3 py-2 text-sm text-stone-600">
            {row.old_name}
          </p>
        </div>
        <label className="block min-w-0 text-xs font-medium uppercase tracking-wide text-stone-500">
          New name
          <input
            type="text"
            value={edit.name}
            onChange={(event) =>
              onChange({
                ...edit,
                name: event.target.value,
                selected: true,
              })
            }
            maxLength={200}
            className={fieldClass}
          />
        </label>
      </div>

      {shouldShowDescription(row) ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
              Old description
            </p>
            <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-stone-100 bg-stone-50 px-3 py-2 text-xs leading-5 text-stone-600">
              {row.old_description ?? "(empty)"}
            </p>
          </div>
          <label className="block min-w-0 text-xs font-medium uppercase tracking-wide text-stone-500">
            New description
            <textarea
              value={edit.description}
              onChange={(event) =>
                onChange({
                  ...edit,
                  description: event.target.value,
                  selected: true,
                })
              }
              rows={4}
              maxLength={5000}
              className={`${fieldClass} min-h-24`}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}

export function ProductNameCleanupDialog({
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
  const [preview, setPreview] =
    useState<AdminProductNameCleanupPreview | null>(null);
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [undoTarget, setUndoTarget] = useState<UndoTarget | null>(null);
  const [result, setResult] =
    useState<AdminProductNameCleanupApplied | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [copyStatus, setCopyStatus] = useState<"" | "copied" | "error">(
    "",
  );
  const [error, setError] = useState("");
  const [history, setHistory] = useState<AdminProductNameCleanupBatch[]>(
    [],
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const inFlight = useInFlightGuard();

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);

    try {
      const data = await adminFetch<AdminProductNameCleanupBatch[]>(
        "/admin/products/name-cleanup/batches",
      );
      setHistory(data);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;

    async function load() {
      await Promise.resolve();

      if (!cancelled) {
        await loadHistory();
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [open, loadHistory]);

  function resetPreviewState() {
    setPreview(null);
    setEdits({});
    setResult(null);
    setStatusMessage("");
    setCopyStatus("");
    setError("");
    setConfirmApplyOpen(false);
  }

  async function copyReviewSummary() {
    if (!preview || preview.review_groups.length === 0) {
      return;
    }

    try {
      await navigator.clipboard.writeText(
        reviewSummaryText(preview.review_groups),
      );
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  }

  async function runPreview() {
    if (!supplierId || previewing) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setPreviewing(true);
    setError("");
    setResult(null);
    setStatusMessage("");
    setCopyStatus("");

    try {
      const data = await adminFetch<AdminProductNameCleanupPreview>(
        "/admin/products/name-cleanup/preview",
        {
          method: "POST",
          json: { supplier_id: supplierId },
        },
      );
      setPreview(data);
      setEdits(
        Object.fromEntries(
          data.rows.map((row) => [
            row.product_id,
            {
              name: row.new_name,
              description: row.new_description ?? "",
              selected: row.status === "change",
            },
          ]),
        ),
      );
    } catch (previewError) {
      setError(errorMessage(previewError));
    } finally {
      inFlight.end();
      setPreviewing(false);
    }
  }

  const selectedRows = preview
    ? preview.rows.filter(
        (row) =>
          row.status !== "unchanged" && edits[row.product_id]?.selected,
      )
    : [];

  const reviewRows = preview
    ? preview.rows.filter((row) => row.status === "needs_review")
    : [];
  const changeRows = preview
    ? preview.rows.filter((row) => row.status === "change")
    : [];

  async function applyChanges() {
    if (!preview || selectedRows.length === 0 || applying) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setConfirmApplyOpen(false);
    setApplying(true);
    setError("");
    setStatusMessage("");

    const rows: AdminProductNameCleanupApplyRow[] = selectedRows.map(
      (row) => {
        const edit = edits[row.product_id] ?? {
          name: row.new_name,
          description: row.new_description ?? "",
          selected: true,
        };

        return {
          product_id: row.product_id,
          name: edit.name,
          description: edit.description.trim()
            ? edit.description
            : null,
          seo_title: row.new_seo_title,
          seo_description: row.new_seo_description,
          key_features: row.new_key_features,
        };
      },
    );

    try {
      const data = await adminFetch<AdminProductNameCleanupApplied>(
        "/admin/products/name-cleanup/apply",
        {
          method: "POST",
          json: {
            supplier_id: preview.supplier_id,
            rows,
          },
        },
      );
      setResult(data);
      setPreview(null);
      setEdits({});
      setStatusMessage(
        `Cleaned ${plural(data.updated_count, "product")}.`,
      );
      await revalidateStorefront();
      onChanged();
      await loadHistory();
    } catch (applyError) {
      setError(errorMessage(applyError));
    } finally {
      inFlight.end();
      setApplying(false);
    }
  }

  async function undoBatch() {
    if (!undoTarget || undoing) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    const target = undoTarget;
    setUndoTarget(null);
    setUndoing(true);
    setError("");
    setStatusMessage("");

    try {
      const data = await adminFetch<AdminProductNameCleanupUndoResult>(
        `/admin/products/name-cleanup/batches/${target.id}/undo`,
        { method: "POST" },
      );
      setStatusMessage(
        `Restored ${plural(data.restored_count, "product")}. ${
          data.skipped_count > 0
            ? `${plural(data.skipped_count, "product")} changed since and ${
                data.skipped_count === 1 ? "was" : "were"
              } skipped.`
            : ""
        }`.trim(),
      );
      setResult(null);
      await revalidateStorefront();
      onChanged();
      await loadHistory();
    } catch (undoError) {
      setError(errorMessage(undoError));
      await loadHistory();
    } finally {
      inFlight.end();
      setUndoing(false);
    }
  }

  function updateEdit(productId: string, next: RowEdit) {
    setEdits((current) => ({ ...current, [productId]: next }));
  }

  const busy = previewing || applying || undoing;
  const activeBatches = history.filter((batch) => !batch.undone_at);

  return (
    <>
      <AdminDialog
        open={open}
        onClose={onClose}
        title="Clean product names"
        maxWidth={920}
        canClose={!busy}
        bodyClassName="max-h-[72vh] overflow-y-auto"
        footer={
          <>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={!supplierId || busy}
              className="rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-800 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {previewing ? "Checking..." : "Preview changes"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmApplyOpen(true)}
              disabled={selectedRows.length === 0 || busy}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {applying
                ? "Applying..."
                : `Apply ${plural(selectedRows.length, "product")}`}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-stone-600">
          Decodes supplier short forms and removes SKUs, model numbers and
          supplier brand codes from names, descriptions, SEO text and key
          features. Unknown codes and unclear markers are listed for review
          and are never guessed. SKU and supplier data are not changed.
          Cleanup batches can be undone.
        </p>

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </p>
        ) : null}

        {statusMessage ? (
          <p
            role="status"
            className="mt-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900"
          >
            {statusMessage}
          </p>
        ) : null}

        <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-4">
          <label className="block text-xs font-medium uppercase tracking-wide text-stone-500">
            Supplier
            <select
              value={supplierId}
              onChange={(event) => {
                setSupplierId(event.target.value);
                resetPreviewState();
              }}
              disabled={busy}
              className={fieldClass}
            >
              <option value="">Choose a supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-2 text-xs leading-5 text-stone-500">
            Preview every product for this supplier, edit any proposed row,
            then confirm. Only product text changes; SKU, supplier, price and
            stock stay unchanged.
          </p>
        </div>

        {preview ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Total
                </p>
                <p className="mt-1 text-2xl font-semibold text-stone-900">
                  {preview.counts.total}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Ready
                </p>
                <p className="mt-1 text-2xl font-semibold text-stone-900">
                  {preview.counts.changed}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-800">
                  Needs review
                </p>
                <p className="mt-1 text-2xl font-semibold text-amber-900">
                  {preview.counts.needs_review}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  Unchanged
                </p>
                <p className="mt-1 text-2xl font-semibold text-stone-900">
                  {preview.counts.unchanged}
                </p>
              </div>
            </div>

            {reviewRows.length > 0 ? (
              <section>
                <h4 className="text-sm font-semibold text-amber-900">
                  Needs review ({reviewRows.length})
                </h4>
                <p className="mt-1 text-xs leading-5 text-stone-600">
                  Unknown codes or unclear markers were found. These rows are
                  not selected by default; edit the row and tick Include when
                  it is ready.
                </p>
                {preview.review_groups.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                        Grouped by reason
                      </p>
                      <button
                        type="button"
                        onClick={() => void copyReviewSummary()}
                        className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-900 hover:bg-amber-100"
                      >
                        {copyStatus === "copied"
                          ? "Copied"
                          : "Copy summary"}
                      </button>
                    </div>
                    {copyStatus === "error" ? (
                      <p role="alert" className="mt-1 text-xs text-red-700">
                        Could not copy the summary. Select and copy the text
                        below.
                      </p>
                    ) : null}
                    <ul className="mt-2 space-y-2 text-xs leading-5 text-amber-900">
                      {preview.review_groups.map((group) => (
                        <li
                          key={group.reason}
                          className="break-words"
                        >
                          <span className="font-medium">
                            {group.reason}
                          </span>{" "}
                          ({group.count})
                          {group.examples.length > 0
                            ? ` - ${group.examples.join("; ")}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div className="mt-3 space-y-3">
                  {reviewRows.map((row) => (
                    <CleanupRowCard
                      key={row.product_id}
                      row={row}
                      edit={
                        edits[row.product_id] ?? {
                          name: row.new_name,
                          description: row.new_description ?? "",
                          selected: false,
                        }
                      }
                      onChange={(next) =>
                        updateEdit(row.product_id, next)
                      }
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {changeRows.length > 0 ? (
              <section>
                <h4 className="text-sm font-semibold text-stone-900">
                  Ready to apply ({changeRows.length})
                </h4>
                <p className="mt-1 text-xs leading-5 text-stone-600">
                  Review old and new text. Edit any row before applying.
                </p>
                <div className="mt-3 space-y-3">
                  {changeRows.map((row) => (
                    <CleanupRowCard
                      key={row.product_id}
                      row={row}
                      edit={
                        edits[row.product_id] ?? {
                          name: row.new_name,
                          description: row.new_description ?? "",
                          selected: true,
                        }
                      }
                      onChange={(next) =>
                        updateEdit(row.product_id, next)
                      }
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {preview.counts.changed === 0 &&
            preview.counts.needs_review === 0 ? (
              <p className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-600">
                No product text needs cleaning for this supplier.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5">
          <h4 className="text-sm font-semibold text-stone-900">
            Recent cleanups
          </h4>
          {historyLoading ? (
            <p className="mt-1 text-xs text-stone-500">Loading...</p>
          ) : history.length === 0 ? (
            <p className="mt-1 text-xs text-stone-500">
              No name cleanups have been applied yet.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {history.map((batch) => (
                <li
                  key={batch.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="break-words text-stone-800">
                      {batch.supplier_name ?? "Supplier removed"} -{" "}
                      {plural(batch.item_count, "product")}
                    </p>
                    <p className="text-xs text-stone-500">
                      {new Date(batch.created_at).toLocaleString("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                      {batch.undone_at ? " - undone" : ""}
                    </p>
                  </div>
                  {!batch.undone_at ? (
                    <button
                      type="button"
                      onClick={() =>
                        setUndoTarget({
                          id: batch.id,
                          supplier_name: batch.supplier_name,
                          item_count: batch.item_count,
                        })
                      }
                      disabled={busy}
                      className="min-h-11 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Undo
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {activeBatches.length === 0 && result ? (
            <button
              type="button"
              onClick={() =>
                setUndoTarget({
                  id: result.id,
                  supplier_name: result.supplier_name,
                  item_count: result.item_count,
                })
              }
              disabled={busy}
              className="mt-2 min-h-11 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Undo last cleanup
            </button>
          ) : null}
        </div>
      </AdminDialog>

      <ConfirmDialog
        open={confirmApplyOpen && preview !== null}
        title={`Apply name cleanup to ${plural(
          selectedRows.length,
          "product",
        )}?`}
        description={`This updates product text only for ${plural(
          selectedRows.length,
          "product",
        )} from ${preview?.supplier_name ?? "this supplier"}. SKU, supplier, price and stock are not changed. Every change is saved and can be undone.`}
        confirmLabel="Apply cleanup"
        confirmTone="primary"
        busy={applying}
        onCancel={() => setConfirmApplyOpen(false)}
        onConfirm={() => void applyChanges()}
      />

      <ConfirmDialog
        open={undoTarget !== null}
        title="Undo name cleanup?"
        description={
          undoTarget
            ? `Restore the previous text for ${plural(
                undoTarget.item_count,
                "product",
              )} from ${undoTarget.supplier_name ?? "this supplier"}. Products edited since the cleanup are skipped.`
            : ""
        }
        confirmLabel="Undo cleanup"
        confirmTone="primary"
        busy={undoing}
        onCancel={() => setUndoTarget(null)}
        onConfirm={() => void undoBatch()}
      />
    </>
  );
}
