"use client";

import Image from "next/image";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  clampFocal,
  cropMetrics,
  DEFAULT_FOCAL_X,
  DEFAULT_FOCAL_Y,
  focalObjectPosition,
  frameAspectRatio,
  moveFocalByPixels,
} from "@/lib/imageFocus";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";

export type FocusFrame = {
  label: string;
  ratio: string;
};

export const HERO_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Desktop", ratio: "16 / 9" },
  { label: "Phone", ratio: "9 / 16" },
];

export const ROOM_TILE_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Desktop", ratio: "4 / 3" },
  { label: "Phone", ratio: "1 / 1" },
];

export const CATEGORY_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Menu tile", ratio: "4 / 3" },
];

export const PRODUCT_FOCUS_FRAMES: FocusFrame[] = [
  { label: "Card", ratio: "4 / 5" },
  { label: "Gallery", ratio: "4 / 3" },
];

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  startFocalX: number;
  startFocalY: number;
  stageWidth: number;
  stageHeight: number;
  frameAspect: number;
};

export function ImageFocusEditor({
  imageUrl,
  frames,
  focalX,
  focalY,
  disabled = false,
  mode = "focus",
  onChange,
}: {
  imageUrl: string;
  frames: FocusFrame[];
  focalX?: number;
  focalY?: number;
  disabled?: boolean;
  /**
   * "focus" keeps the existing drag-to-choose crop window for content slots.
   * "contain" shows the whole product photo as it will appear, with no crop.
   */
  mode?: "focus" | "contain";
  onChange?: (x: number, y: number) => void;
}) {
  const containMode = mode === "contain";
  const [activeFrameIndex, setActiveFrameIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [loadedImage, setLoadedImage] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const dragRef = useRef<DragState | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [maxStageHeight, setMaxStageHeight] = useState(420);
  const hasMounted = useRef(false);
  const frame =
    frames[Math.min(activeFrameIndex, frames.length - 1)] ?? frames[0];
  const frameAspect = useMemo(
    () => frameAspectRatio(frame?.ratio ?? "1 / 1"),
    [frame?.ratio],
  );
  const x = clampFocal(focalX);
  const y = clampFocal(focalY);
  const position = focalObjectPosition(x, y);
  const resolvedSrc = resolveMediaImageSrc(imageUrl) ?? imageUrl;
  const imageSize =
    loadedImage?.src === resolvedSrc ? loadedImage : null;
  const stageAspect = containMode
    ? frameAspect
    : imageSize
      ? imageSize.width / imageSize.height
      : frameAspect;
  const stageIsWider = stageAspect > frameAspect;
  const windowWidthPercent = stageIsWider
    ? (frameAspect / stageAspect) * 100
    : 100;
  const windowHeightPercent = stageIsWider
    ? 100
    : (stageAspect / frameAspect) * 100;
  const leftPercent = (x / 100) * (100 - windowWidthPercent);
  const topPercent = (y / 100) * (100 - windowHeightPercent);
  const cappedStageHeight = Math.min(maxStageHeight, 420);
  const baseStageWidth = availableWidth > 0 ? availableWidth : 280;
  let displayWidth = baseStageWidth;
  let displayHeight =
    stageAspect > 0 ? displayWidth / stageAspect : displayWidth;

  if (displayHeight > cappedStageHeight) {
    displayHeight = cappedStageHeight;
    displayWidth = displayHeight * stageAspect;
  }

  useEffect(() => {
    function measure() {
      const container = containerRef.current;

      if (container) {
        setAvailableWidth(container.clientWidth);
      }

      setMaxStageHeight(Math.min(window.innerHeight * 0.5, 420));
    }

    measure();

    const container = containerRef.current;
    let observer: ResizeObserver | null = null;

    if (typeof ResizeObserver === "function" && container) {
      observer = new ResizeObserver(measure);
      observer.observe(container);
    }

    window.addEventListener("resize", measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const probe = new window.Image();

    probe.onload = () => {
      if (!cancelled && probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setLoadedImage({
          src: resolvedSrc,
          width: probe.naturalWidth,
          height: probe.naturalHeight,
        });
      }
    };
    probe.src = resolvedSrc;

    return () => {
      cancelled = true;
      probe.onload = null;
    };
  }, [resolvedSrc]);

  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }

    const timer = window.setTimeout(() => {
      setAnnouncement(
        `Photo position ${x}% from left, ${y}% from top.`,
      );
    }, 300);

    return () => window.clearTimeout(timer);
  }, [x, y]);

  function handlePointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
  ): void {
    if (
      containMode ||
      disabled ||
      event.button !== 0 ||
      event.isPrimary === false
    ) {
      return;
    }

    const stage = stageRef.current;

    if (!stage) {
      return;
    }

    const rect = stage.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startFocalX: x,
      startFocalY: y,
      stageWidth: rect.width,
      stageHeight: rect.height,
      frameAspect,
    };
    setDragging(true);
  }

  function handlePointerMove(
    event: ReactPointerEvent<HTMLDivElement>,
  ): void {
    const drag = dragRef.current;

    if (
      containMode ||
      disabled ||
      !drag ||
      event.pointerId !== drag.pointerId
    ) {
      return;
    }

    event.preventDefault();
    const next = moveFocalByPixels(
      drag.startFocalX,
      drag.startFocalY,
      event.clientX - drag.startX,
      event.clientY - drag.startY,
      drag.stageWidth,
      drag.stageHeight,
      drag.frameAspect,
    );

    onChange?.(next.x, next.y);
  }

  function endPointer(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    dragRef.current = null;
    setDragging(false);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (containMode || disabled || !onChange) {
      return;
    }

    const step = event.shiftKey ? 10 : 2;
    const stage = stageRef.current;
    const rect = stage?.getBoundingClientRect();

    if (!rect) {
      return;
    }

    const metrics = cropMetrics(rect.width, rect.height, frameAspect);

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (metrics.overflowX <= 0) {
        return;
      }

      event.preventDefault();
      onChange(
        clampFocal(
          x + (event.key === "ArrowLeft" ? -step : step),
        ),
        y,
      );
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (metrics.overflowY <= 0) {
        return;
      }

      event.preventDefault();
      onChange(
        x,
        clampFocal(
          y + (event.key === "ArrowUp" ? -step : step),
        ),
      );
    }
  }

  const cursorClass = disabled
    ? "cursor-not-allowed opacity-60"
    : dragging
      ? "cursor-grabbing"
      : "cursor-grab";

  return (
    <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
      {frames.length > 1 ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {frames.map((item, index) => (
            <button
              key={`${item.label}-${item.ratio}`}
              type="button"
              aria-pressed={index === activeFrameIndex}
              disabled={disabled}
              onClick={() => setActiveFrameIndex(index)}
              className={`min-h-11 rounded-lg border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                index === activeFrameIndex
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      <div ref={containerRef} className="flex w-full justify-center">
        <div
          ref={stageRef}
          role={containMode ? undefined : "slider"}
          tabIndex={containMode ? undefined : disabled ? -1 : 0}
          aria-label={containMode ? undefined : "Photo position"}
          aria-valuemin={containMode ? undefined : 0}
          aria-valuemax={containMode ? undefined : 100}
          aria-valuenow={containMode ? undefined : x}
          aria-valuetext={
            containMode
              ? undefined
              : `${x}% from left, ${y}% from top`
          }
          aria-disabled={containMode ? undefined : disabled}
          data-focal-x={containMode ? undefined : x}
          data-focal-y={containMode ? undefined : y}
          data-image-ready={imageSize ? "true" : "false"}
          data-photo-preview={containMode ? "" : undefined}
          data-photo-frame-ratio={
            containMode ? frame?.ratio ?? "1 / 1" : undefined
          }
          className={`relative max-w-full select-none overflow-hidden rounded-lg border ${
            containMode
              ? "border-stone-200 bg-white"
              : `border-stone-300 bg-stone-900 ${cursorClass} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900`
          }`}
          style={{
            width: displayWidth,
            height: displayHeight,
            touchAction: containMode ? undefined : "none",
          }}
          onPointerDown={containMode ? undefined : handlePointerDown}
          onPointerMove={containMode ? undefined : handlePointerMove}
          onPointerUp={containMode ? undefined : endPointer}
          onPointerCancel={containMode ? undefined : endPointer}
          onLostPointerCapture={
            containMode
              ? undefined
              : () => {
                  dragRef.current = null;
                  setDragging(false);
                }
          }
          onDragStart={
            containMode ? undefined : (event) => event.preventDefault()
          }
          onKeyDown={containMode ? undefined : handleKeyDown}
        >
          <Image
            src={resolvedSrc}
            alt=""
            fill
            sizes="(max-width: 640px) 90vw, 560px"
            className="object-contain"
            draggable={false}
          />
          {containMode ? null : (
            <div
              data-focus-window=""
              data-frame-ratio={frame?.ratio ?? "1 / 1"}
              className="pointer-events-none absolute"
              style={{
                left: `${leftPercent}%`,
                top: `${topPercent}%`,
                width: `${windowWidthPercent}%`,
                height: `${windowHeightPercent}%`,
                boxShadow: "0 0 0 9999px rgba(28, 25, 23, 0.55)",
              }}
            >
              <Image
                src={resolvedSrc}
                alt=""
                fill
                sizes="(max-width: 640px) 90vw, 560px"
                className="object-cover"
                style={{ objectPosition: position }}
                draggable={false}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 border border-white"
              />
            </div>
          )}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-600">
          {containMode
            ? "Product photos are always shown in full."
            : "Drag the photo to choose what stays visible."}
        </p>
        {containMode ? null : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange?.(DEFAULT_FOCAL_X, DEFAULT_FOCAL_Y)}
            className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Reset to center
          </button>
        )}
      </div>

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
