import { describe, expect, it } from "vitest";
import {
  ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS,
  ADMIN_LOGIN_CHALLENGE_TTL_MS,
  ADMIN_LOGIN_LOCK_MS,
  ADMIN_LOGIN_MAX_FAILED_ATTEMPTS,
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  ADMIN_SESSION_TTL_MS,
  adminSessionExpiry,
  generateAdminLoginChallengeToken,
  generateAdminPasswordToken,
  generateAdminSessionToken,
  hashAdminLoginChallengeToken,
  hashAdminPasswordToken,
  hashAdminSessionToken,
  normalizeAdminEmail,
} from "../src/lib/adminAuth";

describe("admin auth helpers", () => {
  it("uses the expected expiry and lockout constants", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");

    expect(ADMIN_SESSION_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(adminSessionExpiry(now).getTime()).toBe(
      now.getTime() + ADMIN_SESSION_TTL_MS,
    );
    expect(ADMIN_PASSWORD_RESET_TTL_MS).toBe(30 * 60 * 1000);
    expect(ADMIN_PASSWORD_SET_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(ADMIN_LOGIN_MAX_FAILED_ATTEMPTS).toBe(5);
    expect(ADMIN_LOGIN_LOCK_MS).toBe(15 * 60 * 1000);
    expect(ADMIN_LOGIN_CHALLENGE_TTL_MS).toBe(5 * 60 * 1000);
    expect(ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS).toBe(5);
  });

  it("normalizes emails for lookup and hashing", () => {
    expect(normalizeAdminEmail("  Owner@Example.COM  ")).toBe(
      "owner@example.com",
    );
    expect(normalizeAdminEmail("")).toBeNull();
    expect(normalizeAdminEmail(null)).toBeNull();
    expect(normalizeAdminEmail(42)).toBeNull();
  });
});

describe("admin token helpers", () => {
  it("generates 256-bit base64url tokens and stores only SHA-256 hashes", () => {
    const token = generateAdminSessionToken();
    const hash = hashAdminSessionToken(token);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    expect(hashAdminSessionToken(token)).toBe(hash);
    expect(hashAdminSessionToken(`${token}x`)).not.toBe(hash);
  });

  it("uses the same 256-bit shape for password reset tokens", () => {
    const token = generateAdminPasswordToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashAdminPasswordToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAdminPasswordToken(token)).not.toBe(token);
  });

  it("uses the same 256-bit shape for login challenge tokens", () => {
    const token = generateAdminLoginChallengeToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashAdminLoginChallengeToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAdminLoginChallengeToken(token)).not.toBe(token);
  });
});
