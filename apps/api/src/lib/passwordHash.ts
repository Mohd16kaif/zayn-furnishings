import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_PASSWORD_MAX_LENGTH = 128;

const SCRYPT_ALGORITHM = "scrypt";
const SCRYPT_COST_N = 65536;
const SCRYPT_BLOCK_SIZE_R = 8;
const SCRYPT_PARALLELIZATION_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAX_MEM = 128 * 1024 * 1024;
const DUMMY_PASSWORD = "not-a-real-admin-password-for-timing-only";

type ScryptParams = {
  N: number;
  r: number;
  p: number;
  keylen: number;
};

const DEFAULT_SCRYPT_PARAMS: ScryptParams = {
  N: SCRYPT_COST_N,
  r: SCRYPT_BLOCK_SIZE_R,
  p: SCRYPT_PARALLELIZATION_P,
  keylen: SCRYPT_KEY_LENGTH,
};

function deriveKey(
  password: string,
  salt: Buffer,
  params: ScryptParams,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      params.keylen,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: SCRYPT_MAX_MEM,
      },
      (error, key) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(key);
      },
    );
  });
}

function serializeHash(
  params: ScryptParams,
  salt: Buffer,
  hash: Buffer,
): string {
  return [
    SCRYPT_ALGORITHM,
    `N=${params.N},r=${params.r},p=${params.p},keylen=${params.keylen}`,
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}

function parseStoredHash(stored: string): {
  params: ScryptParams;
  salt: Buffer;
  hash: Buffer;
} | null {
  const parts = stored.split("$");

  if (parts.length !== 4 || parts[0] !== SCRYPT_ALGORITHM) {
    return null;
  }

  const values = new Map<string, number>();

  for (const token of parts[1].split(",")) {
    const [key, rawValue] = token.split("=");

    if (!key || !rawValue || values.has(key)) {
      return null;
    }

    const value = Number(rawValue);

    if (!Number.isInteger(value) || value <= 0) {
      return null;
    }

    values.set(key, value);
  }

  const N = values.get("N");
  const r = values.get("r");
  const p = values.get("p");
  const keylen = values.get("keylen");

  if (
    !N ||
    !r ||
    !p ||
    !keylen ||
    (N & (N - 1)) !== 0 ||
    N < 1024 ||
    N > 1_048_576 ||
    r > 32 ||
    p > 16 ||
    keylen < 16 ||
    keylen > 128 ||
    128 * N * r > SCRYPT_MAX_MEM
  ) {
    return null;
  }

  const salt = Buffer.from(parts[2], "base64url");
  const hash = Buffer.from(parts[3], "base64url");

  if (salt.length < 8 || salt.length > 64 || hash.length !== keylen) {
    return null;
  }

  return { params: { N, r, p, keylen }, salt, hash };
}

export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const hash = await deriveKey(password, salt, params);

  return serializeHash(params, salt, hash);
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parsed = parseStoredHash(storedHash);

  if (!parsed) {
    return false;
  }

  const actual = await deriveKey(password, parsed.salt, parsed.params);

  if (actual.length !== parsed.hash.length) {
    return false;
  }

  return timingSafeEqual(actual, parsed.hash);
}

const dummyHashPromise = hashPassword(DUMMY_PASSWORD);

export async function verifyDummyPassword(password: string): Promise<boolean> {
  return verifyPassword(password, await dummyHashPromise);
}

export type AdminPasswordValidation =
  | { ok: true }
  | { ok: false; message: string };

export function validateAdminPassword(
  password: unknown,
  email?: string | null,
): AdminPasswordValidation {
  if (typeof password !== "string") {
    return { ok: false, message: "Password must be 12 to 128 characters." };
  }

  const length = Array.from(password).length;

  if (
    length < ADMIN_PASSWORD_MIN_LENGTH ||
    length > ADMIN_PASSWORD_MAX_LENGTH
  ) {
    return { ok: false, message: "Password must be 12 to 128 characters." };
  }

  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";

  if (
    normalizedEmail &&
    password.trim().toLowerCase() === normalizedEmail
  ) {
    return {
      ok: false,
      message: "Password must not be your email address.",
    };
  }

  return { ok: true };
}
