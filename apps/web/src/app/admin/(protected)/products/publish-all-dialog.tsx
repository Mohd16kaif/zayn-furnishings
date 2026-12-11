"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BULK_PUBLISH_CONFIRM_THRESHOLD,
  BULK_PUBLISH_CONFIRM_WORD,
} from "@zayn/shared";
import {
  AdminApiError,
  adminFetch,
  type AdminBulkPublishApplied,
  type AdminBulkPublishPreview,
  type AdminBulkPublishUndoResult,
} from "@/lib/adminApi";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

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
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [preview, setPreview] = useState<AdminBulkPublishPreview | null>(
    null,
  );
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [loadError, setLoadError] = useState("");
  const [includeWithoutPhoto, setIncludeWithoutPhoto] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [confirmUndoOpen, setConfirmUndoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useInFlightGuard();
  const { toasts, showToast, dismissToast } = useAdminToast();

  const loadPreview = useCallback(async () => {
    setStatus("loading");
    setLoadError("");

    try {
      const data = await adminFetch<AdminBulkPublishPreview>(
        "/admin/products/bulk-publish/preview",
      );
      setPreview(data);
      setStatus("ready");
    } catch (loadFailure) {
      setLoadError(errorMessage(loadFailure));
      setStatus("error");
    }
  }, []);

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
  const affected = counts
    ? includeWithoutPhoto
      ? counts.ready + counts.ready_without_photo
      : counts.ready
    : 0;
  const needsTypedPublish = affected > BULK_PUBLISH_CONFIRM_THRESHOLD;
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
            include_without_photo: includeWithoutPhoto,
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
        title="Publish all ready products"
        maxWidth={640}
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
              {busy
                ? "Working..."
                : `Publish ${plural(affected, "product")}`}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-stone-600">
          Publish every draft that has a price of at least $1.00, at least one
          photo, and a category. You can undo the last bulk publish.
        </p>

        {status === "loading" ? (
          <p className="mt-4 text-sm text-stone-500">
            Counting draft products...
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
                  Ready
                </p>
                <p className="mt-1 text-2xl font-semibold text-green-900">
                  {counts.ready}
                </p>
              </div>
              <div className="col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 sm:col-span-1">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-800">
                  Not ready
                </p>
                <p className="mt-1 text-2xl font-semibold text-amber-900">
                  {counts.not_ready}
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                Why some drafts are not ready
              </h3>
              <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
                <li className="rounded-lg border border-stone-200 px-3 py-2">
                  <span className="block text-xs uppercase tracking-wide text-stone-500">
                    No price
                  </span>
                  <span className="font-medium text-stone-900">
                    {counts.missing_price}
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
              </ul>
              <p className="mt-2 text-xs leading-5 text-stone-500">
                A product missing more than one item is counted under each
                reason.
              </p>
            </div>

            <label className="flex items-start gap-3 rounded-lg border border-stone-200 px-4 py-3 text-sm text-stone-800">
              <input
                type="checkbox"
                checked={includeWithoutPhoto}
                onChange={(event) =>
                  setIncludeWithoutPhoto(event.target.checked)
                }
                className="mt-0.5 h-4 w-4 rounded border-stone-300"
              />
              <span>
                Also publish products without photos
                <span className="mt-1 block text-xs leading-5 text-stone-500">
                  Applies only to drafts that already have a price and a
                  category.
                </span>
              </span>
            </label>

            {includeWithoutPhoto && counts.ready_without_photo > 0 ? (
              <p
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                Placeholders will show on the storefront for{" "}
                {plural(counts.ready_without_photo, "product")} without a
                photo.
              </p>
            ) : null}

            <p className="text-sm text-stone-700">
              This will publish {plural(affected, "product")}.
            </p>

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
        )} will become active and visible on the storefront. You can undo this immediately with Undo last bulk publish.`}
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
