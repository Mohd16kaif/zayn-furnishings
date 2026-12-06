export const DEFAULT_FOCAL_X = 50;
export const DEFAULT_FOCAL_Y = 50;

export function clampFocal(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_FOCAL_X;
  }

  return Math.min(100, Math.max(0, Math.round(value)));
}

export function focalObjectPosition(
  x: number | null | undefined,
  y: number | null | undefined,
): string {
  return `${clampFocal(x)}% ${clampFocal(y)}%`;
}

export type CropMetrics = {
  windowWidth: number;
  windowHeight: number;
  overflowX: number;
  overflowY: number;
};

export function frameAspectRatio(ratio: string): number {
  const [width, height] = ratio
    .split("/")
    .map((part) => Number(part.trim()));

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return 1;
  }

  return width / height;
}

export function cropMetrics(
  stageWidth: number,
  stageHeight: number,
  frameAspect: number,
): CropMetrics {
  if (
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    !Number.isFinite(frameAspect) ||
    stageWidth <= 0 ||
    stageHeight <= 0 ||
    frameAspect <= 0
  ) {
    return {
      windowWidth: 0,
      windowHeight: 0,
      overflowX: 0,
      overflowY: 0,
    };
  }

  const stageAspect = stageWidth / stageHeight;

  if (stageAspect > frameAspect) {
    const windowHeight = stageHeight;
    const windowWidth = stageHeight * frameAspect;

    return {
      windowWidth,
      windowHeight,
      overflowX: Math.max(0, stageWidth - windowWidth),
      overflowY: 0,
    };
  }

  const windowWidth = stageWidth;
  const windowHeight = stageWidth / frameAspect;

  return {
    windowWidth,
    windowHeight,
    overflowX: 0,
    overflowY: Math.max(0, stageHeight - windowHeight),
  };
}

export function focalToWindowPosition(
  focalX: number | null | undefined,
  focalY: number | null | undefined,
  stageWidth: number,
  stageHeight: number,
  frameAspect: number,
): { left: number; top: number } {
  const metrics = cropMetrics(stageWidth, stageHeight, frameAspect);

  return {
    left: (clampFocal(focalX) / 100) * metrics.overflowX,
    top: (clampFocal(focalY) / 100) * metrics.overflowY,
  };
}

export function focalFromWindowPosition(
  left: number,
  top: number,
  stageWidth: number,
  stageHeight: number,
  frameAspect: number,
): { x: number; y: number } {
  const metrics = cropMetrics(stageWidth, stageHeight, frameAspect);

  return {
    x:
      metrics.overflowX > 0
        ? clampFocal((left / metrics.overflowX) * 100)
        : DEFAULT_FOCAL_X,
    y:
      metrics.overflowY > 0
        ? clampFocal((top / metrics.overflowY) * 100)
        : DEFAULT_FOCAL_Y,
  };
}

export function moveFocalByPixels(
  focalX: number | null | undefined,
  focalY: number | null | undefined,
  deltaX: number,
  deltaY: number,
  stageWidth: number,
  stageHeight: number,
  frameAspect: number,
): { x: number; y: number } {
  const metrics = cropMetrics(stageWidth, stageHeight, frameAspect);
  const x = clampFocal(focalX);
  const y = clampFocal(focalY);

  return {
    x:
      metrics.overflowX > 0
        ? clampFocal(x - (deltaX / metrics.overflowX) * 100)
        : x,
    y:
      metrics.overflowY > 0
        ? clampFocal(y - (deltaY / metrics.overflowY) * 100)
        : y,
  };
}
