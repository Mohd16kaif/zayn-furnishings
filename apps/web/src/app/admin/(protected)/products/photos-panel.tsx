"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminFetch,
  type AdminPhotoFailure,
  type AdminPhotoFailureList,
  type AdminPhotoFailureReason,
  type AdminPhotoStatus,
} from "@/lib/adminApi";
import { AdminDialog } from "@/components/admin/admin-dialog";

const REASON_LABELS: Record<AdminPhotoFailureReason, string> = {
  too_large: "Too large",
  not_an_image: "Not an image",
  not_found: "Not found",
  timeout: "Timed out",
  low_disk: "Low disk space",
  other: "Other",
};

function reasonLabel(reason: string | null): string {
  if (reason && reason in REASON_LABELS) {
    return REASON_LABELS[reason as AdminPhotoFailureReason];
  }

  return "Other";
}

function totalFailures(status: AdminPhotoStatus | null): number {
  if (!status) {
    return 0;
  }

  return Object.values(status.failures_by_reason).reduce(
    (total, value) => total + (value ?? 0),
    0,
  );
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function PhotosPanel({
  onChanged,
}: {
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<AdminPhotoStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"start" | "retry" | null>(null);
  const [pollTick, setPollTick] = useState(0);
  const [failedOpen, setFailedOpen] = useState(false);
  const [failed, setFailed] = useState<AdminPhotoFailureList | null>(null);
  const [failedError, setFailedError] = useState("");
  const [failedLoading, setFailedLoading] = useState(false);
  const wasRunning = useRef(false);
  const expectRefresh = useRef(false);
  const mounted = useRef(true);

  const loadStatus = useCallback(async () => {
    try {
      const data = await adminFetch<AdminPhotoStatus>(
        "/admin/products/photos",
      );

      if (!mounted.current) {
        return;
      }

      setStatus(data);
      setError("");

      if (
        (wasRunning.current || expectRefresh.current) &&
        !data.job.running
      ) {
        expectRefresh.current = false;
        onChanged();
      }

      wasRunning.current = data.job.running;
    } catch (loadError) {
      if (mounted.current) {
        setError(
          errorMessage(loadError, "Could not load the photo status."),
        );
      }
    }
  }, [onChanged]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void loadStatus();
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadStatus, pollTick]);

  useEffect(() => {
    if (!status?.job.running) {
      return;
    }

    const timer = window.setTimeout(
      () => setPollTick((value) => value + 1),
      3000,
    );

    return () => window.clearTimeout(timer);
  }, [status?.job.running, pollTick]);

  async function startJob(action: "start" | "retry") {
    if (busy) {
      return;
    }

    setBusy(action);
    setError("");
    expectRefresh.current = true;

    try {
      await adminFetch(
        action === "start"
          ? "/admin/products/photos/start"
          : "/admin/products/photos/retry",
        { method: "POST" },
      );
      setPollTick((value) => value + 1);
    } catch (startError) {
      expectRefresh.current = false;
      setError(
        errorMessage(
          startError,
          action === "start"
            ? "Could not start the photo download."
            : "Could not retry the failed photos.",
        ),
      );
    } finally {
      setBusy(null);
    }
  }

  async function openFailed() {
    setFailedOpen(true);
    setFailedLoading(true);
    setFailedError("");

    try {
      const data = await adminFetch<AdminPhotoFailureList>(
        "/admin/products/photos/failed",
      );
      setFailed(data);
    } catch (loadError) {
      setFailedError(
        errorMessage(loadError, "Could not load the failed photos."),
      );
    } finally {
      setFailedLoading(false);
    }
  }

  const job = status?.job ?? null;
  const running = job?.running ?? false;
  const failedCount = totalFailures(status);
  const waiting = status?.products_waiting ?? 0;
  const retriable = status?.failed_retriable ?? 0;
  const progressTotal = job?.total_products ?? 0;
  const progressDone = job?.processed_products ?? 0;
  const progressPercent =
    progressTotal > 0
      ? Math.min(100, Math.round((progressDone / progressTotal) * 100))
      : 0;

  return (
    <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-stone-900">Photos</h2>
          <p className="mt-1 text-sm leading-6 text-stone-600">
            Supplier photos download in the background after an import.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button
            type="button"
            onClick={() => void startJob("start")}
            disabled={running || waiting === 0 || busy !== null}
            className="min-h-11 flex-1 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
          >
            {busy === "start" ? "Starting..." : "Download missing photos"}
          </button>
          <button
            type="button"
            onClick={() => void startJob("retry")}
            disabled={running || retriable === 0 || busy !== null}
            className="min-h-11 flex-1 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
          >
            {busy === "retry" ? "Retrying..." : "Retry failed"}
          </button>
          <button
            type="button"
            onClick={() => void openFailed()}
            className="min-h-11 flex-1 px-2 text-sm font-medium text-stone-700 underline underline-offset-2 hover:text-stone-900 sm:flex-none"
          >
            View failed photos
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="With photos" value={status?.products_with_photos ?? 0} />
        <Stat label="Waiting" value={waiting} />
        <Stat
          label="No image link"
          value={status?.products_without_image_link ?? 0}
        />
        <Stat label="Failed" value={failedCount} />
      </div>

      {running ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-stone-600">
            <span>
              Downloading {progressDone} of {progressTotal} product
              {progressTotal === 1 ? "" : "s"}
            </span>
            <span>
              {job?.images_saved ?? 0} photo
              {job?.images_saved === 1 ? "" : "s"} saved
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Photo download progress"
            aria-valuemin={0}
            aria-valuemax={Math.max(progressTotal, 1)}
            aria-valuenow={progressDone}
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-200"
          >
            <div
              className="h-full bg-stone-900 transition-all"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      ) : null}

      {job?.stopped === "low-disk" ? (
        <p className="mt-3 text-sm text-red-700" role="status">
          The media disk is low, so the download stopped. Free space and use
          Retry failed.
        </p>
      ) : null}

      {job?.last_error ? (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {job.last_error}
        </p>
      ) : null}

      {error ? (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <AdminDialog
        open={failedOpen}
        onClose={() => setFailedOpen(false)}
        title="Failed photos"
        maxWidth={640}
        bodyClassName="max-h-[60vh] overflow-y-auto"
        footer={
          <button
            type="button"
            onClick={() => setFailedOpen(false)}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Close
          </button>
        }
      >
        {failedLoading ? (
          <p className="text-sm text-stone-600">Loading failed photos...</p>
        ) : failedError ? (
          <p className="text-sm text-red-700" role="alert">
            {failedError}
          </p>
        ) : failed && failed.items.length > 0 ? (
          <ul className="space-y-3">
            {failed.items.map((item: AdminPhotoFailure, index) => (
              <li
                key={`${item.sku ?? item.name}-${index}`}
                className="rounded-lg border border-stone-200 bg-stone-50 p-3"
              >
                <p className="break-words text-sm font-medium text-stone-900">
                  {item.name}
                </p>
                <p className="mt-0.5 break-words text-xs text-stone-500">
                  {item.sku ?? "No SKU"}
                </p>
                <p className="mt-1 text-sm text-stone-700">
                  {reasonLabel(item.reason)}
                  {item.message ? `: ${item.message}` : ""}
                </p>
                {item.failed_at ? (
                  <p className="mt-1 text-xs text-stone-500">
                    {new Date(item.failed_at).toLocaleString()}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-stone-600">
            No failed photos are recorded.
          </p>
        )}
      </AdminDialog>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
      <p className="break-words text-xs font-medium uppercase tracking-wide text-stone-500">
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold text-stone-900">{value}</p>
    </div>
  );
}
