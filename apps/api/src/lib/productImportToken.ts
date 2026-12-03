import { createHmac, timingSafeEqual } from "node:crypto";

export const PRODUCT_IMPORT_PREVIEW_TTL_MS = 15 * 60 * 1000;

const TOKEN_VERSION = "v1";

function signatureFor(
  secret: string,
  expiresAt: number,
  fileHash: string,
): string {
  return createHmac("sha256", secret)
    .update(`${TOKEN_VERSION}\n${expiresAt}\n${fileHash}`)
    .digest("hex");
}

export function signProductImportPreview(input: {
  fileHash: string;
  secret: string;
  now?: Date;
  ttlMs?: number;
}): string {
  const now = input.now ?? new Date();
  const expiresAt =
    now.getTime() + (input.ttlMs ?? PRODUCT_IMPORT_PREVIEW_TTL_MS);
  const signature = signatureFor(
    input.secret,
    expiresAt,
    input.fileHash,
  );

  return `${TOKEN_VERSION}.${expiresAt}.${signature}`;
}

export function verifyProductImportPreview(input: {
  token: string;
  fileHash: string;
  secret: string;
  now?: Date;
}): { ok: true } | { ok: false; reason: "invalid" | "expired" } {
  const parts = input.token.split(".");

  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) {
    return { ok: false, reason: "invalid" };
  }

  const expiresAt = Number(parts[1]);

  if (!Number.isFinite(expiresAt)) {
    return { ok: false, reason: "invalid" };
  }

  if (expiresAt < (input.now ?? new Date()).getTime()) {
    return { ok: false, reason: "expired" };
  }

  const expected = signatureFor(
    input.secret,
    expiresAt,
    input.fileHash,
  );
  const actualBuffer = Buffer.from(parts[2], "hex");
  const expectedBuffer = Buffer.from(expected, "hex");

  if (actualBuffer.length !== expectedBuffer.length) {
    return { ok: false, reason: "invalid" };
  }

  if (!timingSafeEqual(actualBuffer, expectedBuffer)) {
    return { ok: false, reason: "invalid" };
  }

  return { ok: true };
}
