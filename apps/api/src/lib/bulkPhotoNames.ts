export const BULK_PHOTO_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
] as const;

export type ParsedBulkPhotoFilename = {
  filename: string;
  stem: string;
  exactSku: string;
  baseSku: string | null;
  slot: number | null;
};

function baseFileName(filename: string): string {
  const normalized = filename.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");

  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

export function parseBulkPhotoFilename(
  filename: string,
): ParsedBulkPhotoFilename | null {
  const baseName = baseFileName(filename.trim());

  if (!baseName) {
    return null;
  }

  const dot = baseName.lastIndexOf(".");

  if (dot <= 0) {
    return null;
  }

  const extension = baseName.slice(dot).toLowerCase();

  if (
    !(BULK_PHOTO_EXTENSIONS as readonly string[]).includes(extension)
  ) {
    return null;
  }

  const stem = baseName.slice(0, dot).trim();

  if (!stem) {
    return null;
  }

  const match = /^(.*)_(\d+)$/.exec(stem);
  let baseSku: string | null = null;
  let slot: number | null = null;

  if (match) {
    const base = match[1].trim();
    const number = Number(match[2]);

    if (base && Number.isSafeInteger(number) && number >= 1) {
      baseSku = base;
      slot = number;
    }
  }

  return {
    filename: baseName,
    stem,
    exactSku: stem,
    baseSku,
    slot,
  };
}
