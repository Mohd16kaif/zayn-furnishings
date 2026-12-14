import { createHash, randomInt, timingSafeEqual } from "node:crypto";

export const RECOVERY_CODE_COUNT = 8;
export const RECOVERY_CODE_LENGTH = 10;
export const RECOVERY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRecoveryCode(): string {
  let code = "";

  for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
    code += RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)];
  }

  return code;
}

export function generateRecoveryCodes(
  count: number = RECOVERY_CODE_COUNT,
): string[] {
  const codes: string[] = [];

  while (codes.length < count) {
    const code = generateRecoveryCode();

    if (!codes.includes(code)) {
      codes.push(code);
    }
  }

  return codes;
}

export function normalizeRecoveryCode(input: unknown): string | null {
  if (typeof input !== "string") {
    return null;
  }

  const normalized = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");

  if (
    normalized.length !== RECOVERY_CODE_LENGTH ||
    !new RegExp(`^[${RECOVERY_CODE_ALPHABET}]+$`).test(normalized)
  ) {
    return null;
  }

  return normalized;
}

export function hashRecoveryCode(code: string): string {
  const normalized = normalizeRecoveryCode(code);

  if (!normalized) {
    throw new Error("Invalid recovery code.");
  }

  return createHash("sha256").update(normalized).digest("hex");
}

export function recoveryCodeHashMatches(
  storedHash: string,
  code: string,
): boolean {
  const normalized = normalizeRecoveryCode(code);

  if (!normalized) {
    return false;
  }

  const candidate = Buffer.from(
    createHash("sha256").update(normalized).digest("hex"),
    "hex",
  );
  const stored = Buffer.from(storedHash, "hex");

  if (stored.length !== candidate.length) {
    return false;
  }

  return timingSafeEqual(stored, candidate);
}
