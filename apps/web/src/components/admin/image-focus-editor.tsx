"use client";

import Image from "next/image";
import {
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  clampFocal,
  DEFAULT_FOCAL_X,
  DEFAULT_FOCAL_Y,
  focalObjectPosition,
} from "@/lib/imageFocus";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";

export type FocusFrame = {
  label: string;
  ratio: string;
};

export const HERO_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Desktop banner", ratio: "16 / 9" },
  { label: "Phone banner", ratio: "9 / 16" },
];

export const ROOM_TILE_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Desktop tile", ratio: "4 / 3" },
  { label: "Phone tile", ratio: "1 / 1" },
];

export const CATEGORY_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Shop menu tile", ratio: "4 / 3" },
];

export const PRODUCT_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Product card / phone gallery", ratio: "4 / 5" },
  { label: "Desktop gallery", ratio: "4 / 3" },
];

function focalFromPointer(
  clientX: number,
  clientY: number,
  rect: DOMRect,
): { x: number; y: number } {
  const x = rect.width > 0 ? ((clientX - rect.left) / rect.width) * 100 : 50;
  const y = rect.height > 0 ? ((clientY - rect.top) / rect.height) * 100 : 50;

  return { x: clampFocal(x), y: clampFocal(y) };
}

export function ImageFocusEditor({
  imageUrl,
  frames,
  focalX,
  focalY,
  disabled = false,
  onChange,
}: {
  imageUrl: string;
  frames: FocusFrame[];
  focalX: number;
  focalY: number;
  disabled?: boolean;
  onChange: (x: number, y: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const activePointer = useRef<number | null>(null);
  const frameId = useId();
  const x = clampFocal(focalX);
  const y = clampFocal(focalY);
  const position = focalObjectPosition(x, y);
  const resolvedSrc = resolveMediaImageSrc(imageUrl) ?? imageUrl;

  function updateFromPointer(
    event: ReactPointerEvent<HTMLDivElement>,
  ): void {
    const next = focalFromPointer(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );

    onChange(next.x, next.y);
  }

  function handlePointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
  ): void {
    if (disabled || event.button !== 0) {
      return;
    }

    event.preventDefault();
    activePointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    updateFromPointer(event);
  }

  function handlePointerMove(
    event: ReactPointerEvent<HTMLDivElement>,
  ): void {
    if (
      disabled ||
      activePointer.current === null ||
      event.pointerId !== activePointer.current
    ) {
      return;
    }

    event.preventDefault();
    updateFromPointer(event);
  }

  function endPointer(event: ReactPointerEvent<HTMLDivElement>): void {
    if (activePointer.current === event.pointerId) {
      activePointer.current = null;
      setDragging(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
      <p className="text-sm font-medium text-stone-800">What stays visible</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {frames.map((frame, index) => (
          <figure key={`${frame.label}-${index}`} className="min-w-0">
            <figcaption className="mb-1 text-xs text-stone-500">
              {frame.label}
            </figcaption>
            <div
              className={`relative w-full select-none overflow-hidden rounded-lg border border-stone-300 bg-stone-100 ${
                disabled
                  ? "cursor-not-allowed opacity-60"
                  : dragging
                    ? "cursor-grabbing"
                    : "cursor-grab"
              }`}
              style={{ aspectRatio: frame.ratio, touchAction: "none" }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={endPointer}
              onPointerCancel={endPointer}
              onDragStart={(event) => event.preventDefault()}
            >
              <Image
                src={resolvedSrc}
                alt=""
                fill
                sizes="(max-width: 640px) 90vw, 320px"
                className="object-cover"
                style={{ objectPosition: position }}
                draggable={false}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-stone-900/70 shadow"
                style={{ left: `${x}%`, top: `${y}%` }}
              />
            </div>
          </figure>
        ))}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${frameId}-x`}
            className="flex items-center justify-between gap-2 text-xs font-medium text-stone-700"
          >
            <span>Left to right</span>
            <span className="tabular-nums text-stone-500">{x}%</span>
          </label>
          <input
            id={`${frameId}-x`}
            type="range"
            min={0}
            max={100}
            step={1}
            value={x}
            disabled={disabled}
            onChange={(event) =>
              onChange(clampFocal(Number(event.target.value)), y)
            }
            className="mt-1 h-11 w-full accent-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
        <div>
          <label
            htmlFor={`${frameId}-y`}
            className="flex items-center justify-between gap-2 text-xs font-medium text-stone-700"
          >
            <span>Up to down</span>
            <span className="tabular-nums text-stone-500">{y}%</span>
          </label>
          <input
            id={`${frameId}-y`}
            type="range"
            min={0}
            max={100}
            step={1}
            value={y}
            disabled={disabled}
            onChange={(event) =>
              onChange(x, clampFocal(Number(event.target.value)))
            }
            className="mt-1 h-11 w-full accent-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-500">
          Dragging the photo sets the focus point.
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(DEFAULT_FOCAL_X, DEFAULT_FOCAL_Y)}
          className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Reset to center
        </button>
      </div>
    </div>
  );
}
