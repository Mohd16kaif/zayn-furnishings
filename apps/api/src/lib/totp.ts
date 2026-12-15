import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { PUBLIC_BRAND_NAME } from "@zayn/shared";

export const TOTP_ISSUER = PUBLIC_BRAND_NAME;
export const TOTP_SECRET_BYTES = 20;
export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_WINDOW_STEPS = 1;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map(
  Array.from(BASE32_ALPHABET).map((character, index) => [character, index]),
);
const ENCRYPTION_VERSION = "v1";
const ENCRYPTION_SALT = "zayn-admin-totp-encryption-salt-v1";
const ENCRYPTION_INFO = "zayn-admin-totp-secret-encryption-v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const normalized = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/=+$/g, "");

  if (!normalized) {
    throw new Error("Invalid base32 secret.");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const character of normalized) {
    const digit = BASE32_LOOKUP.get(character);

    if (digit === undefined) {
      throw new Error("Invalid base32 secret.");
    }

    value = (value << 5) | digit;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

export function currentTotpStep(now: Date | number = new Date()): number {
  const timeMs = typeof now === "number" ? now : now.getTime();

  return Math.floor(timeMs / 1000 / TOTP_PERIOD_SECONDS);
}

export function generateHotp(
  secret: Buffer,
  counter: number | bigint,
  digits: number = TOTP_DIGITS,
): string {
  const counterValue = BigInt(counter);

  if (counterValue < 0n) {
    throw new Error("Invalid counter.");
  }

  if (!Number.isInteger(digits) || digits < 6 || digits > 8) {
    throw new Error("Invalid digit count.");
  }

  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counterValue);
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function generateTotpCodeAtStep(
  secret: Buffer,
  step: number,
  digits: number = TOTP_DIGITS,
): string {
  return generateHotp(secret, step, digits);
}

export function generateTotpCodeForTime(
  secret: Buffer,
  now: Date | number,
  digits: number = TOTP_DIGITS,
): string {
  return generateTotpCodeAtStep(secret, currentTotpStep(now), digits);
}

export type VerifyTotpResult =
  | { ok: true; step: number }
  | { ok: false; reason: "invalid_format" | "mismatch" | "replayed" };

function constantTimeCodeEquals(expected: string, candidate: string): boolean {
  const expectedBuffer = Buffer.from(expected, "utf8");
  const candidateBuffer = Buffer.from(candidate, "utf8");

  if (expectedBuffer.length !== candidateBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, candidateBuffer);
}

export function verifyTotpCode(input: {
  secret: Buffer;
  code: unknown;
  now: Date | number;
  lastUsedStep?: number | null;
  window?: number;
  digits?: number;
}): VerifyTotpResult {
  const digits = input.digits ?? TOTP_DIGITS;
  const code =
    typeof input.code === "string" ? input.code.trim() : "";

  if (!new RegExp(`^\\d{${digits}}$`).test(code)) {
    return { ok: false, reason: "invalid_format" };
  }

  const currentStep = currentTotpStep(input.now);
  const window = input.window ?? TOTP_WINDOW_STEPS;
  let matchedStep: number | null = null;

  for (
    let offset = -window;
    offset <= window;
    offset += 1
  ) {
    const step = currentStep + offset;
    const expected = generateTotpCodeAtStep(input.secret, step, digits);

    if (constantTimeCodeEquals(expected, code) && matchedStep === null) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { ok: false, reason: "mismatch" };
  }

  if (
    typeof input.lastUsedStep === "number" &&
    matchedStep <= input.lastUsedStep
  ) {
    return { ok: false, reason: "replayed" };
  }

  return { ok: true, step: matchedStep };
}

export function buildTotpAuthUri(input: {
  secret: string;
  account: string;
  issuer?: string;
}): string {
  const issuer = input.issuer ?? TOTP_ISSUER;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(
    input.account,
  )}`;
  const params = new URLSearchParams({
    secret: input.secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });

  return `otpauth://totp/${label}?${params.toString()}`;
}

function deriveEncryptionKey(adminAuthSecret: string): Buffer {
  const derived = hkdfSync(
    "sha256",
    Buffer.from(adminAuthSecret, "utf8"),
    Buffer.from(ENCRYPTION_SALT, "utf8"),
    Buffer.from(ENCRYPTION_INFO, "utf8"),
    32,
  );

  return Buffer.from(derived);
}

export function encryptAdminSecret(
  plaintext: string,
  adminAuthSecret: string,
): string {
  if (!plaintext) {
    throw new Error("Secret is required.");
  }

  if (!adminAuthSecret) {
    throw new Error("Admin auth secret is required.");
  }

  const key = deriveEncryptionKey(adminAuthSecret);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    ENCRYPTION_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function decryptAdminSecret(
  encryptedPayload: string,
  adminAuthSecret: string,
): string | null {
  if (!encryptedPayload || !adminAuthSecret) {
    return null;
  }

  const parts = encryptedPayload.split(".");

  if (parts.length !== 4 || parts[0] !== ENCRYPTION_VERSION) {
    return null;
  }

  try {
    const iv = Buffer.from(parts[1], "base64url");
    const authTag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");

    if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
      return null;
    }

    const key = deriveEncryptionKey(adminAuthSecret);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}
