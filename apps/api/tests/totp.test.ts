import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  buildTotpAuthUri,
  currentTotpStep,
  decryptAdminSecret,
  encryptAdminSecret,
  generateHotp,
  generateTotpCodeAtStep,
  generateTotpSecret,
  verifyTotpCode,
} from "../src/lib/totp";

const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("TOTP helpers", () => {
  it("matches the RFC 6238 SHA-1 test vectors", () => {
    const vectors: Array<[number, string]> = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];

    for (const [seconds, expected] of vectors) {
      const counter = Math.floor(seconds / 30);
      expect(generateHotp(RFC_SECRET, counter, 8)).toBe(expected);
    }

    expect(generateTotpCodeAtStep(RFC_SECRET, Math.floor(59 / 30))).toBe(
      "287082",
    );
  });

  it("encodes and decodes base32 secrets", () => {
    expect(base32Encode(RFC_SECRET)).toBe(
      "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    );
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")).toEqual(
      RFC_SECRET,
    );
    expect(
      base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq"),
    ).toEqual(RFC_SECRET);

    const secret = generateTotpSecret();
    expect(secret).toHaveLength(20);
    expect(base32Decode(base32Encode(secret))).toEqual(secret);
  });

  it("accepts the current step plus or minus one and rejects the edges", () => {
    const secret = generateTotpSecret();
    const now = new Date(1_700_000_010_000);
    const step = currentTotpStep(now);

    const results = [-2, -1, 0, 1, 2].map((offset) =>
      verifyTotpCode({
        secret,
        code: generateTotpCodeAtStep(secret, step + offset),
        now,
      }),
    );

    expect(results[0]).toEqual({ ok: false, reason: "mismatch" });
    expect(results[1]).toEqual({ ok: true, step: step - 1 });
    expect(results[2]).toEqual({ ok: true, step });
    expect(results[3]).toEqual({ ok: true, step: step + 1 });
    expect(results[4]).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejects replayed and older time steps", () => {
    const secret = generateTotpSecret();
    const now = new Date(1_700_000_010_000);
    const step = currentTotpStep(now);
    const code = generateTotpCodeAtStep(secret, step);

    expect(
      verifyTotpCode({
        secret,
        code,
        now,
        lastUsedStep: step - 1,
      }),
    ).toEqual({ ok: true, step });

    expect(
      verifyTotpCode({
        secret,
        code,
        now,
        lastUsedStep: step,
      }),
    ).toEqual({ ok: false, reason: "replayed" });

    expect(
      verifyTotpCode({
        secret,
        code,
        now,
        lastUsedStep: step + 1,
      }),
    ).toEqual({ ok: false, reason: "replayed" });

    expect(
      verifyTotpCode({
        secret,
        code: generateTotpCodeAtStep(secret, step - 1),
        now,
        lastUsedStep: step,
      }),
    ).toEqual({ ok: false, reason: "replayed" });
  });

  it("rejects wrong length and non-digit input", () => {
    const secret = generateTotpSecret();
    const now = new Date(1_700_000_010_000);
    const step = currentTotpStep(now);
    const code = generateTotpCodeAtStep(secret, step);

    for (const invalid of [
      "",
      "12345",
      "1234567",
      "12345a",
      "abcdef",
      `${code.slice(0, 5)}x`,
      "123 456",
    ]) {
      expect(
        verifyTotpCode({ secret, code: invalid, now }),
      ).toEqual({ ok: false, reason: "invalid_format" });
    }

    const wrongCode = code === "000000" ? "111111" : "000000";
    expect(
      verifyTotpCode({ secret, code: wrongCode, now }),
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("builds the otpauth URI with issuer and account", () => {
    const uri = buildTotpAuthUri({
      secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      account: "owner@example.com",
    });
    const parsed = new URL(uri);

    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("K%26M");
    expect(parsed.searchParams.get("issuer")).toBe("K&M Furniture Gallery");
    expect(parsed.searchParams.get("secret")).toBe(
      "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    );
    expect(parsed.searchParams.get("algorithm")).toBe("SHA1");
    expect(parsed.searchParams.get("digits")).toBe("6");
    expect(parsed.searchParams.get("period")).toBe("30");
    expect(decodeURIComponent(parsed.pathname)).toContain(
      "K&M Furniture Gallery:owner@example.com",
    );
  });

  it("encrypts secrets with AES-256-GCM using a random IV", () => {
    const adminSecret = "a".repeat(48);
    const plaintext = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const first = encryptAdminSecret(plaintext, adminSecret);
    const second = encryptAdminSecret(plaintext, adminSecret);

    expect(first).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain(plaintext);
    expect(decryptAdminSecret(first, adminSecret)).toBe(plaintext);
    expect(decryptAdminSecret(second, adminSecret)).toBe(plaintext);
    expect(decryptAdminSecret(first, "b".repeat(48))).toBeNull();

    const parts = first.split(".");
    const tamperedCiphertext =
      parts[3].slice(0, -1) + (parts[3].endsWith("A") ? "B" : "A");
    expect(
      decryptAdminSecret(
        [parts[0], parts[1], parts[2], tamperedCiphertext].join("."),
        adminSecret,
      ),
    ).toBeNull();
    expect(decryptAdminSecret("v2.invalid", adminSecret)).toBeNull();
  });
});
