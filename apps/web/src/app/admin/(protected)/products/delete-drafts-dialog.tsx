"use client";

import { useState } from "react";
import {
  AdminApiError,
  adminFetch,
  type AdminFilterDeleteResult,
  type AdminProductFilterPayload,
} from "@/lib/adminApi";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import { AdminDialog } from "@/components/admin/admin-dialog";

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

export function DeleteDraftsDialog({
  open,
  filter,
  filterDescription,
  counts,
  onClose,
  onDeleted,
}: {
  open: boolean;
  filter: AdminProductFilterPayload;
  filterDescription: string;
  counts: {
    matchedDrafts: number;
    deletableDrafts: number;
    draftsInOrders: number;
  };
  onClose: () => void;
  onDeleted: (result: AdminFilterDeleteResult) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useInFlightGuard();
  const canDelete =
    counts.matchedDrafts > 0 &&
    counts.deletableDrafts > 0 &&
    /^\d{6}$/.test(code.trim()) &&
    !busy;

  async function confirmDelete() {
    if (!canDelete) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const result = await adminFetch<AdminFilterDeleteResult>(
        "/admin/products/filter-delete",
        {
          method: "POST",
          json: { filter, code: code.trim() },
        },
      );
      setCode("");
      onDeleted(result);
    } catch (deleteError) {
      setError(errorMessage(deleteError));
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      title="Delete draft products?"
      role="alertdialog"
      maxWidth={560}
      canClose={!busy}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void confirmDelete()}
            disabled={!canDelete}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy
              ? "Deleting..."
              : `Delete ${counts.deletableDrafts} draft${
                  counts.deletableDrafts === 1 ? "" : "s"
                }`}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm leading-6 text-stone-600">
        <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
            Current filter
          </p>
          <p className="mt-1 break-words font-medium text-stone-900">
            {filterDescription}
          </p>
        </div>

        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-900">
          <p>
            Matching drafts: <strong>{counts.matchedDrafts}</strong>. Will be
            deleted: <strong>{counts.deletableDrafts}</strong>. Kept because
            they appear in orders:{" "}
            <strong>{counts.draftsInOrders}</strong>.
          </p>
          <p className="mt-2">
            Only draft products matching the current filter are deleted. Live
            and archived products are never deleted. Photos belonging to
            deleted drafts are removed; shared photo files are kept. The server
            recalculates the matching drafts when you confirm.
          </p>
        </div>

        <label className="block text-sm text-stone-800">
          <span className={labelClass}>Current authenticator code</span>
          <input
            id="draft-delete-code"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(event) =>
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
            }
            disabled={busy}
            autoComplete="one-time-code"
            data-autofocus
            className={inputClass}
          />
        </label>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </p>
        ) : null}
      </div>
    </AdminDialog>
  );
}
