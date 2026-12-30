"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BULK_PUBLISH_CONFIRM_THRESHOLD,
  BULK_PUBLISH_CONFIRM_WORD,
  BULK_UNPUBLISH_CONFIRM_WORD,
} from "@zayn/shared";
import {
  AdminApiError,
  adminFetch,
  type AdminBulkPublishApplied,
  type AdminBulkPublishPreview,
  type AdminBulkPublishUndoResult,
  type AdminBulkUnpublishApplied,
  type AdminSupplier,
} from "@/lib/adminApi";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

const fieldClass =
  "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500";

function plural(count: number, singular: string, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

function formatWhen(value: string): string {
  return new Date(value).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.status === 403) {
      return "Only the owner can publish products in bulk. Sign in as the owner and try again.";
    }

    if (error.status === 401) {
      return "Your session has expired. Sign in again.";
    }

    if (error.fields) {
      const first = Object.values(error.fields)[0];

      if (first) {
        return first;
      }
    }
  }

  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

export function PublishAllDialog({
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
  const [preview, setPreview] = useState<AdminBulkPublishPreview | null>(
    null,
  );
  const [supplierId, setSupplierId] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [loadError, setLoadError] = useState("");
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [confirmUnpublishOpen, setConfirmUnpublishOpen] = useState(false);
  const [confirmUndoOpen, setConfirmUndoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useInFlightGuard();
  const { toasts, showToast, dismissToast } = useAdminToast();

  const previewUrl = supplierId
    ? `/admin/products/bulk-publish/preview?supplier_id=${encodeURIComponent(
        supplierId,
      )}`
    : "/admin/products/bulk-publish/preview";

  const loadPreview = useCallback(async () => {
    setStatus("loading");
    setLoadError("");

    try {
      const data = await adminFetch<AdminBulkPublishPreview>(previewUrl);
      setPreview(data);
      setStatus("ready");
    } catch (loadFailure) {
      setLoadError(errorMessage(loadFailure));
      setStatus("error");
    }
  }, [previewUrl]);

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();

      if (!cancelled) {
        await loadPreview();
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [open, loadPreview]);

  const counts = preview?.counts;
  const affected = counts?.ready ?? 0;
  const activeTotal = counts?.active_total ?? 0;
  const needsTypedPublish = affected > BULK_PUBLISH_CONFIRM_THRESHOLD;
  const needsTypedUnpublish =
    activeTotal > BULK_PUBLISH_CONFIRM_THRESHOLD;
  const lastBatch = preview?.last_batch ?? null;
  const undoCount = lastBatch?.product_count ?? 0;
  const needsTypedUndo = undoCount > BULK_PUBLISH_CONFIRM_THRESHOLD;

  async function publishNow() {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmPublishOpen(false);
    setBusy(true);

    try {
      const data = await adminFetch<AdminBulkPublishApplied>(
        "/admin/products/bulk-publish",
        {
          method: "POST",
          json: {
            ...(supplierId ? { supplier_id: supplierId } : {}),
            ...(needsTypedPublish
              ? { confirmation: BULK_PUBLISH_CONFIRM_WORD }
              : {}),
          },
        },
      );

      showToast(
        "success",
        `Published ${plural(data.published_count, "product")}. The storefront will refresh shortly.`,
      );
      await revalidateStorefront().catch(() => undefined);
      onChanged();
      await loadPreview();
    } catch (publishError) {
      showToast(
        "error",
        `Could not publish products: ${errorMessage(publishError)}`,
      );
      await loadPreview();
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  async function unpublishNow() {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmUnpublishOpen(false);
    setBusy(true);

    try {
      const data = await adminFetch<AdminBulkUnpublishApplied>(
        "/admin/products/bulk-publish/unpublish",
        {
          method: "POST",
          json: {
            ...(supplierId ? { supplier_id: supplierId } : {}),
            ...(needsTypedUnpublish
              ? { confirmation: BULK_UNPUBLISH_CONFIRM_WORD }
              : {}),
          },
        },
      );

      showToast(
        "success",
        `Moved ${plural(data.unpublished_count, "product")} back to draft. The storefront will refresh shortly.`,
      );
      await revalidateStorefront().catch(() => undefined);
      onChanged();
      await loadPreview();
    } catch (unpublishError) {
      showToast(
        "error",
        `Could not unpublish products: ${errorMessage(unpublishError)}`,
      );
      await loadPreview();
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  async function undoNow() {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmUndoOpen(false);
    setBusy(true);

    try {
      const data = await adminFetch<AdminBulkPublishUndoResult>(
        "/admin/products/bulk-publish/undo",
        {
          method: "POST",
          json: needsTypedUndo
            ? { confirmation: BULK_PUBLISH_CONFIRM_WORD }
            : {},
        },
      );

      showToast(
        "success",
        `Moved ${plural(data.restored_count, "product")} back to draft. The storefront will refresh shortly.`,
      );
      await revalidateStorefront().catch(() => undefined);
      onChanged();
      await loadPreview();
    } catch (undoError) {
      showToast(
        "error",
        `Could not undo the bulk publish: ${errorMessage(undoError)}`,
      );
      await loadPreview();
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  return (
    <>
      <AdminDialog
        open={open}
        onClose={onClose}
        title="Bulk publish and unpublish"
        maxWidth={680}
        canClose={!busy}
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
              onClick={() => setConfirmPublishOpen(true)}
              disabled={busy || status !== "ready" || affected === 0}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Working..." : `Publish ${plural(affected, "product")}`}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-stone-600">
          Publish drafts only when they have a price above $0 and above
          supplier cost, a category, and at least one photo. Unpublish active
          products back to draft in bulk.
        </p>

        <div className="mt-4 max-w-sm">
          <label
            htmlFor="bulk-publish-supplier"
            className="block text-xs font-medium uppercase tracking-wide text-stone-500"
          >
            Supplier
          </label>
          <select
            id="bulk-publish-supplier"
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
            disabled={busy}
            className={fieldClass}
          >
            <option value="">All suppliers</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </select>
        </div>

        {status === "loading" ? (
          <p className="mt-4 text-sm text-stone-500">
            Counting products...
          </p>
        ) : null}

        {status === "error" ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <p>{loadError}</p>
            <button
              type="button"
              onClick={() => void loadPreview()}
              className="mt-3 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              Try again
            </button>
          </div>
        ) : null}

        {status === "ready" && counts ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-600">
                  Draft products
                </p>
                <p className="mt-1 text-2xl font-semibold text-stone-900">
                  {counts.draft_total}
                </p>
              </div>
              <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                <p className="text-xs font-medium uppercase tracking-wide text-green-800">
                  Ready to publish
                </p>
                <p className="mt-1 text-2xl font-semibold text-green-900">
                  {counts.ready}
                </p>
              </div>
              <div className="col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 sm:col-span-1">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-800">
                  Skipped
                </p>
                <p className="mt-1 text-2xl font-semibold text-amber-900">
                  {counts.not_ready}
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                Skipped drafts and why
              </h3>
              <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    No price / below $1.00
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.missing_price}
                  </span>
                </li>
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    Price not above supplier cost
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.price_not_above_cost}
                  </span>
                </li>
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    No photo
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.missing_image}
                  </span>
                </li>
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    No category
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.missing_category}
                  </span>
                </li>
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    Missing name or SKU
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.missing_name_sku}
                  </span>
                </li>
              </ul>
              <p className="mt-2 text-xs leading-5 text-stone-500">
                A product missing more than one item is counted under each
                reason. Products without a photo are never published in bulk.
              </p>
            </div>

            <p className="text-sm text-stone-700">
              This will publish {plural(affected, "product")}.
            </p>

            <section className="border-t border-stone-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">
                    Unpublish active products
                  </h3>
                  <p className="mt-1 text-sm text-stone-600">
                    {plural(activeTotal, "active product")} will move back to
                    draft.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmUnpublishOpen(true)}
                  disabled={busy || activeTotal === 0}
                  className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {`Unpublish ${plural(activeTotal, "product")}`}
                </button>
              </div>
            </section>

            <section className="border-t border-stone-200 pt-4">
              <h3 className="text-sm font-semibold text-stone-900">
                Undo last bulk publish
              </h3>
              {lastBatch ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 px-4 py-3">
                  <p className="text-sm text-stone-700">
                    {plural(lastBatch.product_count, "product")} published{" "}
                    {formatWhen(lastBatch.created_at)}.
                    {lastBatch.undone ? (
                      <span className="mt-1 block text-xs text-stone-500">
                        This batch was already undone.
                      </span>
                    ) : null}
                  </p>
                  {!lastBatch.undone ? (
                    <button
                      type="button"
                      onClick={() => setConfirmUndoOpen(true)}
                      disabled={busy}
                      className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Undo last bulk publish
                    </button>
                  ) : null}
                </div>
              ) : (
                <p className="mt-2 text-sm text-stone-500">
                  No bulk publish yet.
                </p>
              )}
            </section>
          </div>
        ) : null}
      </AdminDialog>

      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <ConfirmDialog
        open={confirmPublishOpen}
        title={`Publish ${plural(affected, "product")}?`}
        description={`${plural(
          affected,
          "product",
        )} will become active and visible on the storefront. Products without a price, with a price not above supplier cost, or without a photo are skipped.`}
        confirmLabel="Publish products"
        confirmTone="primary"
        busy={busy}
        typedConfirmation={
          needsTypedPublish
            ? {
                word: BULK_PUBLISH_CONFIRM_WORD,
                label: `Type ${BULK_PUBLISH_CONFIRM_WORD} to confirm`,
                hint: `This batch publishes ${affected} products.`,
              }
            : undefined
        }
        onCancel={() => setConfirmPublishOpen(false)}
        onConfirm={() => void publishNow()}
      />

      <ConfirmDialog
        open={confirmUnpublishOpen}
        title={`Unpublish ${plural(activeTotal, "product")}?`}
        description={`${plural(
          activeTotal,
          "product",
        )} will move back to draft and disappear from the storefront.`}
        confirmLabel="Unpublish products"
        busy={busy}
        typedConfirmation={
          needsTypedUnpublish
            ? {
                word: BULK_UNPUBLISH_CONFIRM_WORD,
                label: `Type ${BULK_UNPUBLISH_CONFIRM_WORD} to confirm`,
                hint: `This batch unpublishes ${activeTotal} products.`,
              }
            : undefined
        }
        onCancel={() => setConfirmUnpublishOpen(false)}
        onConfirm={() => void unpublishNow()}
      />

      <ConfirmDialog
        open={confirmUndoOpen}
        title={`Undo the last bulk publish of ${plural(
          undoCount,
          "product",
        )}?`}
        description={`${plural(
          undoCount,
          "product",
        )} will move back to draft and disappear from the storefront.`}
        confirmLabel="Undo bulk publish"
        busy={busy}
        typedConfirmation={
          needsTypedUndo
            ? {
                word: BULK_PUBLISH_CONFIRM_WORD,
                label: `Type ${BULK_PUBLISH_CONFIRM_WORD} to confirm`,
                hint: `This undo moves ${undoCount} products back to draft.`,
              }
            : undefined
        }
        onCancel={() => setConfirmUndoOpen(false)}
        onConfirm={() => void undoNow()}
      />
    </>
  );
}
