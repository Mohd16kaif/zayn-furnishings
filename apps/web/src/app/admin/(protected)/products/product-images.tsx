"use client";

import Image from "next/image";
import { useRef, useState, type DragEvent } from "react";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  ImageFocusEditor,
  PRODUCT_FOCUS_FRAMES,
} from "@/components/admin/image-focus-editor";
import {
  adminFetch,
  adminUpload,
  AdminApiError,
  type AdminProductImage,
} from "@/lib/adminApi";
import {
  DEFAULT_FOCAL_X,
  DEFAULT_FOCAL_Y,
  focalObjectPosition,
} from "@/lib/imageFocus";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";
import type { ToastKind } from "@/components/admin/admin-toast";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 10;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

const buttonClass =
  "rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40";

type FileIssue = {
  name: string;
  message: string;
};

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError || error instanceof Error) {
    return error.message;
  }

  return fallback;
}

export function ProductImages({
  productId,
  initialImages,
  onToast,
}: {
  productId: string;
  initialImages: AdminProductImage[];
  onToast: (kind: ToastKind, message: string) => void;
}) {
  const [images, setImages] = useState<AdminProductImage[]>(initialImages);
  const [altDrafts, setAltDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialImages.map((image) => [image.id, image.alt_text ?? ""]),
    ),
  );
  const [focusDrafts, setFocusDrafts] = useState<
    Record<string, { x: number; y: number }>
  >(() =>
    Object.fromEntries(
      initialImages.map((image) => [
        image.id,
        { x: image.focal_x, y: image.focal_y },
      ]),
    ),
  );
  const [altErrors, setAltErrors] = useState<Record<string, string>>({});
  const [savingAltId, setSavingAltId] = useState<string | null>(null);
  const [busyImageId, setBusyImageId] = useState<string | null>(null);
  const [confirmImage, setConfirmImage] =
    useState<AdminProductImage | null>(null);
  const [reordering, setReordering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileIssues, setFileIssues] = useState<FileIssue[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlight = useInFlightGuard();

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) {
      return;
    }

    const files = Array.from(fileList);
    const remaining = MAX_IMAGES - images.length;
    const issues: FileIssue[] = [];
    const accepted: File[] = [];

    for (const file of files) {
      if (!ACCEPTED_TYPES.includes(file.type)) {
        issues.push({
          name: file.name,
          message: "Use a JPG, PNG, or WebP photo.",
        });
        continue;
      }

      if (file.size > MAX_BYTES) {
        issues.push({
          name: file.name,
          message: "This photo is larger than 8 MB.",
        });
        continue;
      }

      accepted.push(file);
    }

    setFileIssues(issues);

    if (remaining <= 0) {
      onToast(
        "error",
        `This product already has ${MAX_IMAGES} photos. Delete one before adding another.`,
      );
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      return;
    }

    const allowed = accepted.slice(0, remaining);

    for (const file of accepted.slice(remaining)) {
      issues.push({
        name: file.name,
        message: `You can add ${remaining} more photo${
          remaining === 1 ? "" : "s"
        } to reach the ${MAX_IMAGES} photo limit.`,
      });
    }

    if (allowed.length === 0) {
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    const formData = new FormData();

    for (const file of allowed) {
      formData.append("files", file);
    }

    setFileIssues([...issues]);
    setUploading(true);
    setUploadProgress(0);

    try {
      const uploaded = await adminUpload<AdminProductImage[]>(
        `/admin/products/${productId}/images`,
        formData,
        setUploadProgress,
      );

      setImages((previous) => [...previous, ...uploaded]);
      setAltDrafts((previous) => {
        const next = { ...previous };
        for (const image of uploaded) {
          next[image.id] = image.alt_text ?? "";
        }
        return next;
      });
      setFocusDrafts((previous) => {
        const next = { ...previous };
        for (const image of uploaded) {
          next[image.id] = {
            x: image.focal_x ?? DEFAULT_FOCAL_X,
            y: image.focal_y ?? DEFAULT_FOCAL_Y,
          };
        }
        return next;
      });
      onToast(
        "success",
        `${uploaded.length} photo${uploaded.length === 1 ? "" : "s"} added.`,
      );
    } catch (error) {
      onToast(
        "error",
        `Could not upload the photos: ${errorMessage(
          error,
          "please try again.",
        )}`,
      );
    } finally {
      inFlight.end();
      setUploading(false);
      setUploadProgress(null);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  }

  async function persistOrder(next: AdminProductImage[]) {
    if (!inFlight.begin()) {
      return;
    }

    setReordering(true);

    try {
      const updated = await adminFetch<AdminProductImage[]>(
        `/admin/products/${productId}/images/reorder`,
        {
          method: "PATCH",
          json: next.map((image, index) => ({
            id: image.id,
            sort_order: index,
          })),
        },
      );
      setImages(updated);
      onToast("success", "Photo order updated.");
    } catch (error) {
      onToast(
        "error",
        `Could not reorder the photos: ${errorMessage(
          error,
          "please try again.",
        )}`,
      );
    } finally {
      inFlight.end();
      setReordering(false);
    }
  }

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;

    if (target < 0 || target >= images.length) {
      return;
    }

    const next = [...images];
    [next[index], next[target]] = [next[target], next[index]];
    void persistOrder(next);
  }

  function makeMain(index: number) {
    if (index <= 0) {
      return;
    }

    const next = [
      images[index],
      ...images.slice(0, index),
      ...images.slice(index + 1),
    ];
    void persistOrder(next);
  }

  async function saveImageDetails(image: AdminProductImage) {
    const value = (altDrafts[image.id] ?? "").trim();
    const focus = focusDrafts[image.id] ?? {
      x: image.focal_x,
      y: image.focal_y,
    };

    if (value.length > 200) {
      setAltErrors((previous) => ({
        ...previous,
        [image.id]: "Keep the description under 200 characters.",
      }));
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setSavingAltId(image.id);
    setAltErrors((previous) => {
      const next = { ...previous };
      delete next[image.id];
      return next;
    });

    try {
      const updated = await adminFetch<AdminProductImage>(
        `/admin/products/${productId}/images/${image.id}`,
        {
          method: "PATCH",
          json: {
            alt_text: value || null,
            focal_x: focus.x,
            focal_y: focus.y,
          },
        },
      );

      setImages((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      setAltDrafts((previous) => ({
        ...previous,
        [image.id]: updated.alt_text ?? "",
      }));
      setFocusDrafts((previous) => ({
        ...previous,
        [image.id]: { x: updated.focal_x, y: updated.focal_y },
      }));
      onToast("success", "Photo details saved.");
    } catch (error) {
      const message = errorMessage(
        error,
        "Unable to save the description. Please try again.",
      );

      setAltErrors((previous) => ({
        ...previous,
        [image.id]: message,
      }));
      onToast("error", `Could not save the photo details: ${message}`);
    } finally {
      inFlight.end();
      setSavingAltId(null);
    }
  }

  async function removeImage(image: AdminProductImage) {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmImage(null);
    setBusyImageId(image.id);

    try {
      await adminFetch(`/admin/products/${productId}/images/${image.id}`, {
        method: "DELETE",
      });
      setImages((previous) =>
        previous.filter((item) => item.id !== image.id),
      );
      setAltDrafts((previous) => {
        const next = { ...previous };
        delete next[image.id];
        return next;
      });
      setFocusDrafts((previous) => {
        const next = { ...previous };
        delete next[image.id];
        return next;
      });
      onToast("success", "Photo deleted.");
    } catch (error) {
      onToast(
        "error",
        `Could not delete the photo: ${errorMessage(
          error,
          "please try again.",
        )}`,
      );
    } finally {
      inFlight.end();
      setBusyImageId(null);
    }
  }

  const actionsDisabled = uploading || reordering || busyImageId !== null;

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-stone-900">Images</h2>
          <p className="mt-1 text-sm text-stone-600">
            Use clear, bright photos. JPG, PNG or WebP, up to 8 MB each. Up to
            10 photos per product.
          </p>
        </div>
        <p className="text-xs text-stone-500">
          {images.length} of {MAX_IMAGES} photos
        </p>
      </div>

      <div
        className={`mt-4 rounded-2xl border-2 border-dashed p-5 text-center transition ${
          dragging
            ? "border-stone-900 bg-stone-50"
            : "border-stone-300 bg-stone-50/60"
        }`}
        onDragOver={(event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setDragging(false);
          void handleFiles(event.dataTransfer.files);
        }}
      >
        <p className="text-sm font-medium text-stone-800">
          Drag photos here
        </p>
        <p className="mt-1 text-xs text-stone-500">
          Or choose them from your computer.
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading || images.length >= MAX_IMAGES}
          className="mt-3 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Choose photos
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={(event) => void handleFiles(event.target.files)}
        />
      </div>

      <p className="mt-2 text-xs text-stone-600">
        Drag the photo to choose what stays visible.
      </p>
      <p className="mt-1 text-xs text-stone-500">
        Recommended: at least 1200px on the long edge. JPG, PNG or WebP, up
        to 8 MB each.
      </p>

      {uploading ? (
        <div className="mt-3" aria-live="polite">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-stone-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={uploadProgress ?? 0}
          >
            <div
              className="h-full bg-stone-900 transition-all"
              style={{ width: `${uploadProgress ?? 0}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-stone-600">
            Uploading... {uploadProgress ?? 0}%
          </p>
        </div>
      ) : null}

      {fileIssues.length > 0 ? (
        <ul className="mt-3 space-y-1" role="alert">
          {fileIssues.map((issue, index) => (
            <li
              key={`${issue.name}-${index}`}
              className="text-xs text-red-700"
            >
              <span className="font-medium">{issue.name}</span>:{" "}
              {issue.message}
            </li>
          ))}
        </ul>
      ) : null}

      {images.length === 0 ? (
        <p className="mt-5 text-sm text-stone-500">
          No photos yet. Add the first one above.
        </p>
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {images.map((image, index) => {
            const draft = altDrafts[image.id] ?? "";
            const focus = focusDrafts[image.id] ?? {
              x: image.focal_x,
              y: image.focal_y,
            };
            const isSaved =
              draft === (image.alt_text ?? "") &&
              focus.x === image.focal_x &&
              focus.y === image.focal_y;

            return (
              <div
                key={image.id}
                className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm"
              >
                <div className="relative bg-stone-100">
                  <Image
                    src={resolveMediaImageSrc(image.url) ?? image.url}
                    alt={image.alt_text ?? "Product photo"}
                    width={400}
                    height={400}
                    className="h-48 w-full object-cover"
                    style={{
                      objectPosition: focalObjectPosition(
                        focus.x,
                        focus.y,
                      ),
                    }}
                  />
                  {index === 0 ? (
                    <span className="absolute left-2 top-2 rounded-full bg-stone-900 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white">
                      Main photo
                    </span>
                  ) : null}
                </div>

                <div className="space-y-3 p-3">
                  <ImageFocusEditor
                    imageUrl={image.url}
                    frames={PRODUCT_FOCUS_FRAMES}
                    focalX={focus.x}
                    focalY={focus.y}
                    disabled={actionsDisabled || savingAltId === image.id}
                    onChange={(x, y) =>
                      setFocusDrafts((previous) => ({
                        ...previous,
                        [image.id]: { x, y },
                      }))
                    }
                  />

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => moveImage(index, -1)}
                      disabled={actionsDisabled || index === 0}
                      className={buttonClass}
                      aria-label={`Move photo ${index + 1} earlier`}
                    >
                      Move earlier
                    </button>
                    <button
                      type="button"
                      onClick={() => moveImage(index, 1)}
                      disabled={
                        actionsDisabled || index === images.length - 1
                      }
                      className={buttonClass}
                      aria-label={`Move photo ${index + 1} later`}
                    >
                      Move later
                    </button>
                    {index > 0 ? (
                      <button
                        type="button"
                        onClick={() => void makeMain(index)}
                        disabled={actionsDisabled}
                        className={buttonClass}
                      >
                        Make main photo
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <label
                      htmlFor={`image-alt-${image.id}`}
                      className="block text-xs font-medium text-stone-700"
                    >
                      Describe the photo for shoppers and screen readers
                    </label>
                    <input
                      id={`image-alt-${image.id}`}
                      value={draft}
                      maxLength={200}
                      onChange={(event) =>
                        setAltDrafts((previous) => ({
                          ...previous,
                          [image.id]: event.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
                    />
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-stone-400">
                        {draft.length}/200
                      </span>
                      <button
                        type="button"
                        onClick={() => void saveImageDetails(image)}
                        disabled={savingAltId === image.id || isSaved}
                        className={buttonClass}
                      >
                        {savingAltId === image.id
                          ? "Saving..."
                          : isSaved
                            ? "Saved"
                            : "Save photo details"}
                      </button>
                    </div>
                    {altErrors[image.id] ? (
                      <p role="alert" className="mt-1 text-xs text-red-700">
                        {altErrors[image.id]}
                      </p>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => setConfirmImage(image)}
                    disabled={actionsDisabled}
                    className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busyImageId === image.id
                      ? "Deleting..."
                      : "Delete photo"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmImage !== null}
        title="Delete this photo?"
        description="The photo will be removed from this product. This cannot be undone."
        confirmLabel="Delete photo"
        busy={busyImageId === confirmImage?.id}
        onCancel={() => setConfirmImage(null)}
        onConfirm={() => {
          if (confirmImage) {
            void removeImage(confirmImage);
          }
        }}
      />
    </section>
  );
}
