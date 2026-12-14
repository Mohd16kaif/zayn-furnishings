import { describe, expect, it } from "vitest";
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_LENGTH,
  recoveryCodeHashMatches,
} from "../src/lib/adminRecoveryCodes";

describe("admin recovery codes", () => {
  it("generates eight unique unambiguous ten-character codes", () => {
    const codes = generateRecoveryCodes();

    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(codes.length);

    for (const code of codes) {
      expect(code).toHaveLength(RECOVERY_CODE_LENGTH);
      expect(code).toMatch(
        new RegExp(`^[${RECOVERY_CODE_ALPHABET}]+$`),
      );
      expect(code).not.toMatch(/[IO01]/);
    }
  });

  it("normalizes and hashes codes without storing plaintext", () => {
    const code = "ABCDE-FGHJK";
    const hash = hashRecoveryCode(code);

    expect(normalizeRecoveryCode(" abcde fghjk ")).toBe("ABCDEFGHJK");
    expect(normalizeRecoveryCode("short")).toBeNull();
    expect(normalizeRecoveryCode("ABCDEFGHI0")).toBeNull();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("ABCDEFGHJK");
    expect(hash).toBe(hashRecoveryCode("abcdefghjk"));
    expect(recoveryCodeHashMatches(hash, "ABCDE-FGHJK")).toBe(true);
    expect(recoveryCodeHashMatches(hash, "ABCDEFGHJL")).toBe(false);
  });
});
