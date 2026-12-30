"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  adminFetch,
  type AdminImportFileOption,
  type AdminMissingPhotoItem,
  type AdminMissingPhotosResponse,
  type AdminSupplier,
} from "@/lib/adminApi";

const HOMELEGANCE_PHOTO_HINT =
  "Dealer site > Item > Product Downloads > search the model number > Product Pictures";

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10";

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);

  return /[",\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

function buildCsvHref(items: AdminMissingPhotoItem[]): string {
  const lines = [
    "sku,name,supplier,file,row,reason",
    ...items.map((item) =>
      [
        item.sku ?? "",
        item.name,
        item.supplier_name ?? "",
        item.file,
        item.row ?? "",
        item.reason_label.toLowerCase(),
      ]
        .map(csvCell)
        .join(","),
    ),
  ];

  return `data:text/csv;charset=utf-8,${encodeURIComponent(
    `${lines.join("\r\n")}\r\n`,
  )}`;
}

export function MissingPhotosClient() {
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [fileFilter, setFileFilter] = useState("");
  const [files, setFiles] = useState<AdminImportFileOption[]>([]);
  const [items, setItems] = useState<AdminMissingPhotoItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState("");

  const loadMissingPhotos = useCallback(async () => {
    setStatus("loading");
    setError("");

    try {
      const params = new URLSearchParams();

      if (supplierId) {
        params.set("supplier_id", supplierId);
      }

      if (fileFilter) {
        params.set("file", fileFilter);
      }

      const query = params.toString();
      const data = await adminFetch<AdminMissingPhotosResponse>(
        `/admin/products/missing-photos${query ? `?${query}` : ""}`,
      );
      setItems(data.items);
      setStatus("ready");
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load missing photos.",
      );
      setStatus("error");
    }
  }, [supplierId, fileFilter]);

  const loadFiles = useCallback(async (nextSupplierId: string) => {
    try {
      const params = new URLSearchParams();

      if (nextSupplierId) {
        params.set("supplier_id", nextSupplierId);
      }

      const query = params.toString();
      const data = await adminFetch<{
        files: AdminImportFileOption[];
      }>(`/admin/products/import-files${query ? `?${query}` : ""}`);
      setFiles(data.files);
    } catch {
      setFiles([]);
    }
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
        // Supplier filter is optional; the list still loads.
      }
    }

    void loadSuppliers();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();

      if (cancelled) {
        return;
      }

      await loadFiles(supplierId);

      if (!cancelled) {
        await loadMissingPhotos();
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [loadFiles, loadMissingPhotos, supplierId]);

  const selectedSupplier = useMemo(
    () => suppliers.find((supplier) => supplier.id === supplierId) ?? null,
    [suppliers, supplierId],
  );
  const showHomeleganceHint =
    /homelegance/i.test(selectedSupplier?.name ?? "") ||
    (!supplierId &&
      items.some((item) => /homelegance/i.test(item.supplier_name ?? "")));
  const csvHref = useMemo(() => buildCsvHref(items), [items]);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
            Catalog
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Missing photos
          </h1>
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Products without a saved photo, including failed supplier photo
            downloads.
          </p>
        </div>
        <Link
          href="/admin/products"
          className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
        >
          Back to products
        </Link>
      </div>

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm text-stone-800">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500">
              Supplier
            </span>
            <select
              id="missing-photos-supplier"
              value={supplierId}
              onChange={(event) => {
                setSupplierId(event.target.value);
                setFileFilter("");
              }}
              className={inputClass}
            >
              <option value="">All suppliers</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm text-stone-800">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-stone-500">
              Import file
            </span>
            <select
              id="missing-photos-file"
              value={fileFilter}
              onChange={(event) => setFileFilter(event.target.value)}
              className={inputClass}
            >
              <option value="">All files</option>
              {files.map((file) => (
                <option key={file.value} value={file.value}>
                  {file.label} ({file.count})
                </option>
              ))}
            </select>
          </label>
        </div>

        {showHomeleganceHint ? (
          <p className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            For Homelegance: {HOMELEGANCE_PHOTO_HINT}
          </p>
        ) : null}
      </section>

      <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium text-stone-800">
            {status === "ready"
              ? `${items.length} product${items.length === 1 ? "" : "s"} missing photos`
              : status === "loading"
                ? "Loading missing photos..."
                : "Could not load missing photos"}
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={csvHref}
              download="missing-photos.csv"
              className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Export CSV
            </a>
            <button
              type="button"
              onClick={() => void loadMissingPhotos()}
              disabled={status === "loading"}
              className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
            >
              Refresh
            </button>
          </div>
        </div>

        {error ? (
          <p role="alert" className="mt-4 text-sm text-red-700">
            {error}
          </p>
        ) : null}

        {status === "ready" && items.length === 0 ? (
          <p className="mt-4 text-sm text-stone-600">
            No products are missing photos.
          </p>
        ) : null}

        {status === "ready" && items.length > 0 ? (
          <div className="zf-admin-table-wrap mt-4 overflow-x-auto rounded-lg border border-stone-200">
            <table className="zf-admin-table w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-3 py-3 font-medium">SKU</th>
                  <th className="px-3 py-3 font-medium">Name</th>
                  <th className="px-3 py-3 font-medium">Supplier</th>
                  <th className="px-3 py-3 font-medium">File</th>
                  <th className="px-3 py-3 font-medium">Row</th>
                  <th className="px-3 py-3 font-medium">Reason</th>
                  <th className="px-3 py-3 font-medium">Photo</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-t border-stone-100 align-top"
                  >
                    <td className="px-3 py-3 font-mono text-xs text-stone-700">
                      {item.sku ?? "—"}
                    </td>
                    <td className="px-3 py-3 text-stone-900">
                      {item.name}
                    </td>
                    <td className="px-3 py-3 text-stone-700">
                      {item.supplier_name ?? "—"}
                    </td>
                    <td className="px-3 py-3 break-words text-stone-700">
                      {item.file}
                    </td>
                    <td className="px-3 py-3 text-stone-700">
                      {item.row ?? "—"}
                    </td>
                    <td className="px-3 py-3 text-stone-700">
                      <span>{item.reason_label}</span>
                      {item.reason === "download_failed" &&
                      item.failure_message ? (
                        <span className="mt-1 block text-xs text-stone-500">
                          {item.failure_message}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3">
                      <Link
                        href={`/admin/products/${item.id}#photos`}
                        aria-label={`Upload photo for ${item.sku ?? item.name}`}
                        className="font-medium text-stone-900 underline underline-offset-2"
                      >
                        Upload photo
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
