"use client";

import { useState } from "react";
import { AdminDialog } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import {
  adminFetch,
  type AdminBulkCategoryResult,
  type AdminBulkCategoryTarget,
  type AdminCategory,
} from "@/lib/adminApi";

const fieldClass =
  "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10";

type Scope = "selected" | "filter";

type ReviewedChange = {
  payload: {
    category_id: string;
    target: AdminBulkCategoryTarget;
  };
  preview: AdminBulkCategoryResult;
};

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;

    if (typeof message === "string" && message.trim()) {
      return message;
    }
  }

  return "Something went wrong. Please try again.";
}

function plural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

export function BulkCategoryDialog({
  categories,
  selectedIds,
  search,
  supplierId,
  supplierName,
  onClose,
  onApplied,
}: {
  categories: AdminCategory[];
  selectedIds: string[];
  search: string;
  supplierId: string;
  supplierName: string | null;
  onClose: () => void;
  onApplied: (message: string) => void;
}) {
  const filterActive = search.trim() !== "" || supplierId !== "";
  const [scope, setScope] = useState<Scope>(
    selectedIds.length > 0 ? "selected" : "filter",
  );
  const [categoryId, setCategoryId] = useState("");
  const [reviewed, setReviewed] = useState<ReviewedChange | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "applying">(
    "idle",
  );
  const [error, setError] = useState("");
  const inFlight = useInFlightGuard();

  function buildPayload(): {
    category_id: string;
    target: AdminBulkCategoryTarget;
  } | null {
    if (!categoryId) {
      setError("Choose a category.");
      return null;
    }

    if (scope === "selected") {
      if (selectedIds.length === 0) {
        setError("Select at least one product in the table.");
        return null;
      }

      return {
        category_id: categoryId,
        target: { type: "selected", product_ids: selectedIds },
      };
    }

    if (!filterActive) {
      setError("Choose a supplier or enter a search on the Products page first.");
      return null;
    }

    return {
      category_id: categoryId,
      target: {
        type: "filter",
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(supplierId ? { supplier_id: supplierId } : {}),
      },
    };
  }

  async function review() {
    if (!inFlight.begin()) {
      return;
    }

    setError("");
    const payload = buildPayload();

    if (!payload) {
      inFlight.end();
      return;
    }

    setStatus("loading");

    try {
      const preview = await adminFetch<AdminBulkCategoryResult>(
        "/admin/products/bulk-category/preview",
        { method: "POST", json: payload },
      );
      setReviewed({ payload, preview });
      setConfirmOpen(true);
    } catch (previewError) {
      setError(errorMessage(previewError));
    } finally {
      inFlight.end();
      setStatus("idle");
    }
  }

  async function apply() {
    if (!reviewed) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setConfirmOpen(false);
    setStatus("applying");
    setError("");

    try {
      const result = await adminFetch<AdminBulkCategoryResult>(
        "/admin/products/bulk-category",
        { method: "POST", json: reviewed.payload },
      );
      onApplied(
        result.updated_count === 0
          ? "No product categories changed."
          : `Set category "${result.category_name}" for ${plural(
              result.updated_count,
              "product",
            )}.`,
      );
    } catch (applyError) {
      setError(errorMessage(applyError));
    } finally {
      inFlight.end();
      setStatus("idle");
    }
  }

  const filterParts = [
    search.trim() ? `search "${search.trim()}"` : null,
    supplierId
      ? `supplier "${supplierName ?? "selected"}"`
      : null,
  ].filter(Boolean);
  const preview = reviewed?.preview ?? null;
  const reviewBlocked =
    !categoryId ||
    (scope === "selected" && selectedIds.length === 0) ||
    (scope === "filter" && !filterActive);

  return (
    <>
      <AdminDialog
        open
        onClose={onClose}
        title="Set category"
        canClose={status !== "applying"}
        footer={
          <>
            <button
              type="button"
              onClick={onClose}
              disabled={status === "applying"}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void review()}
              disabled={
                status !== "idle" ||
                reviewBlocked
              }
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {status === "loading" ? "Checking..." : "Review changes"}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium uppercase tracking-wide text-stone-500">
              Which products?
            </legend>
            <label
              className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-stone-200 p-3 text-sm ${
                selectedIds.length === 0
                  ? "cursor-not-allowed bg-stone-50 text-stone-500"
                  : "text-stone-800"
              }`}
            >
              <input
                type="radio"
                name="bulk-category-scope"
                value="selected"
                checked={scope === "selected"}
                disabled={selectedIds.length === 0}
                onChange={() => {
                  setScope("selected");
                  setReviewed(null);
                  setConfirmOpen(false);
                  setError("");
                }}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                <span className="block font-medium">
                  Selected products ({selectedIds.length})
                </span>
                <span className="mt-0.5 block text-xs leading-5 text-stone-500">
                  {selectedIds.length === 0
                    ? "Tick products in the table to select them."
                    : "Only the ticked products on the Products page."}
                </span>
              </span>
            </label>
            <label
              className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-stone-200 p-3 text-sm ${
                !filterActive
                  ? "cursor-not-allowed bg-stone-50 text-stone-500"
                  : "text-stone-800"
              }`}
            >
              <input
                type="radio"
                name="bulk-category-scope"
                value="filter"
                checked={scope === "filter"}
                disabled={!filterActive}
                onChange={() => {
                  setScope("filter");
                  setReviewed(null);
                  setConfirmOpen(false);
                  setError("");
                }}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                <span className="block font-medium">
                  {filterActive
                    ? `All products matching ${filterParts.join(" and ")}`
                    : "All products matching the search/supplier filter"}
                </span>
                <span className="mt-0.5 block text-xs leading-5 text-stone-500">
                  {filterActive
                    ? "Uses the search and supplier filters only."
                    : "Enter a search or choose a supplier on the Products page first."}
                </span>
              </span>
            </label>
          </fieldset>

          <div>
            <label
              htmlFor="bulk-category-select"
              className="block text-xs font-medium uppercase tracking-wide text-stone-500"
            >
              New category
            </label>
            <select
              id="bulk-category-select"
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.target.value);
                setReviewed(null);
                setConfirmOpen(false);
                setError("");
              }}
              className={fieldClass}
            >
              <option value="">Choose a category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.parent_id
                    ? `— ${category.name}`
                    : category.name}
                </option>
              ))}
            </select>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </div>
      </AdminDialog>

      <ConfirmDialog
        open={confirmOpen && preview !== null}
        title={`Set category for ${plural(
          preview?.matched_count ?? 0,
          "product",
        )}?`}
        description={
          preview
            ? `Change the category to "${preview.category_name}" for ${
                preview.updated_count
              } product${
                preview.updated_count === 1 ? "" : "s"
              }${
                preview.unchanged_count > 0
                  ? `. ${preview.unchanged_count} already ${
                      preview.unchanged_count === 1 ? "has" : "have"
                    } this category`
                  : ""
              }. Prices, stock, and visibility are not changed.`
            : ""
        }
        confirmLabel="Set category"
        confirmTone="primary"
        busy={status === "applying"}
        onConfirm={() => void apply()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
