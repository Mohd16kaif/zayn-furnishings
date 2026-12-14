import { describe, expect, it } from "vitest";
import {
  ADMIN_PASSWORD_MAX_LENGTH,
  ADMIN_PASSWORD_MIN_LENGTH,
  hashPassword,
  validateAdminPassword,
  verifyDummyPassword,
  verifyPassword,
} from "../src/lib/passwordHash";

describe("admin password hashing", () => {
  it("stores a self-describing scrypt hash with a random salt", async () => {
    const password = "correct horse battery staple";
    const first = await hashPassword(password);
    const second = await hashPassword(password);

    expect(first).not.toBe(password);
    expect(first).not.toBe(second);
    expect(first).toMatch(
      /^scrypt\$N=\d+,r=\d+,p=\d+,keylen=\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/,
    );
    expect(first).toContain("N=65536,r=8,p=1,keylen=64");
    expect(await verifyPassword(password, first)).toBe(true);
    expect(await verifyPassword(password, second)).toBe(true);
    expect(await verifyPassword("wrong password here", first)).toBe(false);
    expect(await verifyPassword(password, "not-a-hash")).toBe(false);
    expect(await verifyPassword(password, "scrypt$N=1,r=8,p=1,keylen=64$abc$def")).toBe(
      false,
    );
  });

  it("offers a dummy hash verification path for unknown accounts", async () => {
    expect(await verifyDummyPassword("anything at all")).toBe(false);
  }, 30_000);
});

describe("admin password rules", () => {
  it("requires 12 to 128 characters without composition rules", () => {
    expect(ADMIN_PASSWORD_MIN_LENGTH).toBe(12);
    expect(ADMIN_PASSWORD_MAX_LENGTH).toBe(128);
    expect(validateAdminPassword("a".repeat(11))).toEqual({
      ok: false,
      message: "Password must be 12 to 128 characters.",
    });
    expect(validateAdminPassword("a".repeat(12))).toEqual({ ok: true });
    expect(validateAdminPassword("lowercase only words")).toEqual({
      ok: true,
    });
    expect(validateAdminPassword("a".repeat(128))).toEqual({ ok: true });
    expect(validateAdminPassword("a".repeat(129))).toEqual({
      ok: false,
      message: "Password must be 12 to 128 characters.",
    });
    expect(validateAdminPassword(123456789012)).toEqual({
      ok: false,
      message: "Password must be 12 to 128 characters.",
    });
  });

  it("rejects a password that equals the email", () => {
    const email = "owner@example.com";

    expect(validateAdminPassword(email, email)).toEqual({
      ok: false,
      message: "Password must not be your email address.",
    });
    expect(validateAdminPassword(" OWNER@EXAMPLE.COM ", email)).toEqual({
      ok: false,
      message: "Password must not be your email address.",
    });
    expect(validateAdminPassword("Different@example.com", email)).toEqual({
      ok: true,
    });
  });
});
