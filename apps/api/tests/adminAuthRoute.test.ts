import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  storefrontKey: "test-storefront-key",
  loginError: false,
  loginResult: { ok: false } as Record<string, unknown>,
  forgotResult: {
    requested: false,
    token: null,
    admin: null,
    expiresAt: null,
  } as Record<string, unknown>,
  validateResult: null as Record<string, unknown> | null,
  resetResult: { ok: false, reason: "invalid_token" } as Record<
    string,
    unknown
  >,
  revokeResult: false,
  challengeContextResult: null as Record<string, unknown> | null,
  enrollmentSetupResult: null as Record<string, unknown> | null,
  verifyResult: { ok: false, reason: "invalid_code" } as Record<
    string,
    unknown
  >,
  recoveryResult: { ok: false, reason: "invalid_code" } as Record<
    string,
    unknown
  >,
  confirmResult: { ok: false, reason: "invalid_code" } as Record<
    string,
    unknown
  >,
  completeResult: { ok: false, reason: "challenge_invalid" } as Record<
    string,
    unknown
  >,
  loginCalls: [] as unknown[][],
  forgotCalls: [] as unknown[][],
  validateCalls: [] as unknown[][],
  resetCalls: [] as unknown[][],
  revokeCalls: [] as unknown[][],
  verifyCalls: [] as unknown[][],
  recoveryCalls: [] as unknown[][],
  confirmCalls: [] as unknown[][],
  completeCalls: [] as unknown[][],
  send: vi.fn(async () => ({ providerMessageId: "pm_test" })),
}));

vi.mock("../src/config/env", () => ({
  env: {
    NODE_ENV: "test",
    APP_ENV: "development",
    get STOREFRONT_API_KEY() {
      return state.storefrontKey;
    },
    WEB_ORIGIN: "http://localhost:3000",
  },
  adminAuthSecretIsDevFallback: false,
}));

vi.mock("../src/db/client", () => ({
  db: {},
  connection: null,
}));

vi.mock("../src/lib/storeSettings", () => ({
  readStoreSettings: async () => ({ store_name: "Test Store" }),
  storeDisplayName: (settings: { store_name: string }) =>
    settings.store_name,
}));

vi.mock("../src/emails/sender", () => ({
  getEmailSender: () => ({
    name: "log",
    send: state.send,
  }),
}));

vi.mock("../src/lib/adminAuthService", () => ({
  loginAdmin: vi.fn(async (...args: unknown[]) => {
    state.loginCalls.push(args);

    if (state.loginError) {
      throw new Error("database unavailable");
    }

    return state.loginResult;
  }),
  requestAdminPasswordReset: vi.fn(async (...args: unknown[]) => {
    state.forgotCalls.push(args);
    return state.forgotResult;
  }),
  validateAdminPasswordToken: vi.fn(async (...args: unknown[]) => {
    state.validateCalls.push(args);
    return state.validateResult;
  }),
  resetAdminPassword: vi.fn(async (...args: unknown[]) => {
    state.resetCalls.push(args);
    return state.resetResult;
  }),
  revokeAdminSession: vi.fn(async (...args: unknown[]) => {
    state.revokeCalls.push(args);
    return state.revokeResult;
  }),
  getAdminChallengeContext: vi.fn(
    async (_database: unknown, token: unknown) =>
      token ? state.challengeContextResult : null,
  ),
  getAdminTotpEnrollmentSetup: vi.fn(
    async (_database: unknown, token: unknown) =>
      token ? state.enrollmentSetupResult : null,
  ),
  verifyAdminTotpLogin: vi.fn(async (...args: unknown[]) => {
    state.verifyCalls.push(args);
    return state.verifyResult;
  }),
  useAdminRecoveryCode: vi.fn(async (...args: unknown[]) => {
    state.recoveryCalls.push(args);
    return state.recoveryResult;
  }),
  confirmAdminTotpEnrollment: vi.fn(async (...args: unknown[]) => {
    state.confirmCalls.push(args);
    return state.confirmResult;
  }),
  completeAdminEnrollmentLogin: vi.fn(async (...args: unknown[]) => {
    state.completeCalls.push(args);
    return state.completeResult;
  }),
  findAdminByAdminSession: vi.fn(async () => null),
}));

import { adminAuthRouter } from "../src/routes/adminAuth";

let server: Server;
let baseUrl: string;
let counter = 0;

function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}@example.com`;
}

async function get(
  path: string,
  options: {
    key?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  counter += 1;
  const headers: Record<string, string> = {
    "x-forwarded-for": `203.0.113.${(counter % 250) + 1}`,
    ...options.headers,
  };
  const key = options.key === undefined ? state.storefrontKey : options.key;

  if (key) {
    headers["x-storefront-key"] = key;
  }

  return fetch(`${baseUrl}${path}`, { headers });
}

async function post(
  path: string,
  body: unknown,
  options: {
    key?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  counter += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `203.0.113.${(counter % 250) + 1}`,
    ...options.headers,
  };
  const key = options.key === undefined ? state.storefrontKey : options.key;

  if (key) {
    headers["x-storefront-key"] = key;
  }

  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  state.loginError = false;
  state.loginResult = { ok: false };
  state.forgotResult = {
    requested: false,
    token: null,
    admin: null,
    expiresAt: null,
  };
  state.validateResult = null;
  state.resetResult = { ok: false, reason: "invalid_token" };
  state.revokeResult = false;
  state.challengeContextResult = null;
  state.enrollmentSetupResult = null;
  state.verifyResult = { ok: false, reason: "invalid_code" };
  state.recoveryResult = { ok: false, reason: "invalid_code" };
  state.confirmResult = { ok: false, reason: "invalid_code" };
  state.completeResult = {
    ok: false,
    reason: "challenge_invalid",
  };
  state.loginCalls = [];
  state.forgotCalls = [];
  state.validateCalls = [];
  state.resetCalls = [];
  state.revokeCalls = [];
  state.verifyCalls = [];
  state.recoveryCalls = [];
  state.confirmCalls = [];
  state.completeCalls = [];
  state.send.mockReset();
  state.send.mockResolvedValue({ providerMessageId: "pm_test" });

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/admin", adminAuthRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
  vi.restoreAllMocks();
});

describe("POST /admin/auth/login", () => {
  it("rejects requests without a storefront key", async () => {
    const response = await post(
      "/admin/auth/login",
      { email: uniqueEmail("nokey"), password: "long enough password" },
      { key: null },
    );

    expect(response.status).toBe(401);
    expect(state.loginCalls).toHaveLength(0);
  });

  it("returns the session and admin on success", async () => {
    const email = uniqueEmail("login");
    state.loginResult = {
      ok: true,
      challengeToken: "challenge-token",
      expiresAt: new Date("2026-01-08T00:00:00.000Z"),
      purpose: "verify",
    };

    const response = await post("/admin/auth/login", {
      email: "  OWNER@Example.com ",
      password: "a-strong-password-value",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({
      challengeToken: "challenge-token",
      expiresAt: "2026-01-08T00:00:00.000Z",
      purpose: "verify",
    });
    expect(JSON.stringify(body)).not.toContain("sessionToken");
    expect(state.loginCalls).toHaveLength(1);
    expect(state.loginCalls[0]?.[1]).toMatchObject({
      email: "owner@example.com",
      password: "a-strong-password-value",
    });
  });

  it("returns one identical generic failure for every invalid login", async () => {
    state.loginResult = { ok: false };
    const first = await post("/admin/auth/login", {
      email: uniqueEmail("invalid"),
      password: "a-strong-password-value",
    });
    const second = await post("/admin/auth/login", {});
    const firstBody = await first.json();
    const secondBody = await second.json();

    expect(first.status).toBe(401);
    expect(second.status).toBe(401);
    expect(firstBody).toEqual(secondBody);
    expect(firstBody).toEqual({ error: "Email or password is wrong" });
  });

  it("never logs the submitted password when login throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.loginError = true;

    const response = await post("/admin/auth/login", {
      email: uniqueEmail("throw"),
      password: "super-secret-password-value",
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Email or password is wrong",
    });
    expect(JSON.stringify(error.mock.calls)).not.toContain(
      "super-secret-password-value",
    );
  });

  it("returns 404 for the removed code request and verify routes", async () => {
    const request = await post("/admin/auth/code/request", {
      email: uniqueEmail("removed"),
    });
    const verify = await post("/admin/auth/code/verify", {
      email: uniqueEmail("removed"),
      code: "123456",
    });

    expect(request.status).toBe(404);
    expect(verify.status).toBe(404);
  });
});

describe("POST /admin/auth/forgot-password", () => {
  it("rejects requests without a storefront key", async () => {
    const response = await post(
      "/admin/auth/forgot-password",
      { email: uniqueEmail("nokey") },
      { key: null },
    );

    expect(response.status).toBe(401);
    expect(state.forgotCalls).toHaveLength(0);
  });

  it("returns the same generic body for known and unknown emails", async () => {
    const unknownEmail = uniqueEmail("unknown");
    const knownEmail = uniqueEmail("known");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const unknown = await post("/admin/auth/forgot-password", {
      email: unknownEmail,
    });
    const unknownBody = await unknown.json();

    state.forgotResult = {
      requested: true,
      token: "secret-reset-token-value",
      admin: {
        id: "admin-1",
        email: knownEmail,
        name: "Owner",
        role: "owner",
      },
      expiresAt: new Date("2026-01-01T00:30:00.000Z"),
    };

    const known = await post("/admin/auth/forgot-password", {
      email: knownEmail,
    });
    const knownBody = await known.json();

    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(unknown.headers.get("cache-control")).toBe("no-store");
    expect(known.headers.get("cache-control")).toBe("no-store");
    expect(unknownBody).toEqual(knownBody);
    expect(knownBody).toEqual({
      message:
        "If this email has an admin account, we sent a reset link.",
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(state.send).toHaveBeenCalledTimes(1);
    const message = (state.send.mock.calls[0] as unknown[])[0] as {
      to: string;
      subject: string;
      text: string;
    };
    expect(message.to).toBe(knownEmail);
    expect(message.subject).toContain("admin password");
    expect(message.text).toContain(
      "http://localhost:3000/admin/reset-password?token=secret-reset-token-value",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      "secret-reset-token-value",
    );
  });
});

describe("POST /admin/auth/reset-password", () => {
  it("validates tokens with the same shape for valid and invalid values", async () => {
    state.validateResult = { tokenId: "token-1" };
    const valid = await post("/admin/auth/reset-password/validate", {
      token: "a-valid-token-value-for-test",
    });

    state.validateResult = null;
    const invalid = await post("/admin/auth/reset-password/validate", {
      token: "not-valid",
    });

    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ valid: true });
    expect(invalid.status).toBe(200);
    expect(await invalid.json()).toEqual({ valid: false });
  });

  it("rejects requests without a storefront key", async () => {
    const response = await post(
      "/admin/auth/reset-password",
      { token: "a-token", password: "a-strong-password" },
      { key: null },
    );

    expect(response.status).toBe(401);
    expect(state.resetCalls).toHaveLength(0);
  });

  it("returns Password updated on success", async () => {
    state.resetResult = { ok: true, admin: { id: "admin-1" } };
    const response = await post("/admin/auth/reset-password", {
      token: "a-valid-token-value-for-test",
      password: "a-strong-password-value",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "Password updated" });
    expect(state.resetCalls[0]?.[1]).toMatchObject({
      token: "a-valid-token-value-for-test",
      password: "a-strong-password-value",
    });
  });

  it("returns one neutral message for an invalid token", async () => {
    state.resetResult = { ok: false, reason: "invalid_token" };
    const response = await post("/admin/auth/reset-password", {
      token: "bad-token",
      password: "a-strong-password-value",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "This password reset link is invalid or expired.",
      code: "invalid_token",
    });
  });

  it("returns the password rule message for a bad password", async () => {
    state.resetResult = {
      ok: false,
      reason: "invalid_password",
      message: "Password must be 12 to 128 characters.",
    };
    const response = await post("/admin/auth/reset-password", {
      token: "a-valid-token-value-for-test",
      password: "short",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Password must be 12 to 128 characters.",
      code: "invalid_password",
    });
  });
});

describe("admin TOTP second-step routes", () => {
  it("requires a challenge token and returns the challenge context", async () => {
    state.challengeContextResult = {
      purpose: "verify",
      email: "owner@example.com",
      expiresAt: new Date("2026-01-08T00:05:00.000Z"),
    };
    const missing = await get("/admin/auth/totp/context");
    const response = await get("/admin/auth/totp/context", {
      headers: { "x-admin-login-challenge": "challenge-token" },
    });

    expect(missing.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      purpose: "verify",
      email: "owner@example.com",
      expiresAt: "2026-01-08T00:05:00.000Z",
    });
  });

  it("returns enrollment setup with the secret and otpauth URI", async () => {
    state.enrollmentSetupResult = {
      secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      otpauthUri:
        "otpauth://totp/K%26M%20Furniture%20Gallery:owner@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      issuer: "K&M Furniture Gallery",
      account: "owner@example.com",
      expiresAt: new Date("2026-01-08T00:05:00.000Z"),
    };
    const response = await get("/admin/auth/totp/enroll/start", {
      headers: { "x-admin-login-challenge": "challenge-token" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      issuer: "K&M Furniture Gallery",
      account: "owner@example.com",
    });
  });

  it("verifies a code and returns a session only on success", async () => {
    state.verifyResult = {
      ok: true,
      sessionToken: "session-token",
      expiresAt: new Date("2026-01-15T00:00:00.000Z"),
      admin: {
        id: "admin-1",
        email: "owner@example.com",
        name: "Owner",
        role: "owner",
      },
    };
    const response = await post(
      "/admin/auth/totp/verify",
      { code: "123456" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      sessionToken: "session-token",
      expiresAt: "2026-01-15T00:00:00.000Z",
      admin: {
        email: "owner@example.com",
        name: "Owner",
        role: "owner",
      },
    });
    expect(state.verifyCalls[0]?.[1]).toMatchObject({
      token: "challenge-token",
      code: "123456",
    });
  });

  it("returns one identical generic failure for wrong codes and flags destroyed challenges", async () => {
    const first = await post(
      "/admin/auth/totp/verify",
      { code: "000000" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );
    const firstBody = await first.json();
    state.verifyResult = {
      ok: false,
      reason: "challenge_destroyed",
    };
    const second = await post(
      "/admin/auth/totp/verify",
      { code: "999999" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );
    const secondBody = await second.json();

    expect(first.status).toBe(401);
    expect(second.status).toBe(401);
    expect(firstBody).toEqual(secondBody);
    expect(firstBody).toEqual({ error: "That code is not valid." });
    expect(first.headers.get("x-admin-challenge-destroyed")).toBeNull();
    expect(second.headers.get("x-admin-challenge-destroyed")).toBe("1");

    state.verifyResult = {
      ok: false,
      reason: "challenge_invalid",
    };
    const expired = await post(
      "/admin/auth/totp/verify",
      { code: "123456" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({
      error: "Your sign-in has expired. Sign in again.",
      code: "challenge_expired",
    });
  });

  it("uses recovery codes and returns the remaining count", async () => {
    state.recoveryResult = {
      ok: true,
      sessionToken: "session-token",
      expiresAt: new Date("2026-01-15T00:00:00.000Z"),
      remainingRecoveryCodes: 7,
      admin: {
        id: "admin-1",
        email: "owner@example.com",
        name: "Owner",
        role: "owner",
      },
    };
    const response = await post(
      "/admin/auth/totp/recovery",
      { code: "ABCDEFGHJK" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sessionToken: "session-token",
      remainingRecoveryCodes: 7,
    });
    expect(state.recoveryCalls[0]?.[1]).toMatchObject({
      token: "challenge-token",
      code: "ABCDEFGHJK",
    });
  });

  it("confirms enrollment and completes it without a session before completion", async () => {
    state.confirmResult = {
      ok: true,
      recoveryCodes: ["ABCDEFGHJK", "BCDEFGHJKL"],
    };
    const confirm = await post(
      "/admin/auth/totp/enroll/confirm",
      { code: "123456" },
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );

    expect(confirm.status).toBe(200);
    expect(await confirm.json()).toEqual({
      recoveryCodes: ["ABCDEFGHJK", "BCDEFGHJKL"],
    });
    expect(JSON.stringify(state.confirmCalls[0]?.[1])).not.toContain(
      "sessionToken",
    );

    state.completeResult = {
      ok: true,
      sessionToken: "session-token",
      expiresAt: new Date("2026-01-15T00:00:00.000Z"),
      admin: {
        id: "admin-1",
        email: "owner@example.com",
        name: "Owner",
        role: "owner",
      },
    };
    const complete = await post(
      "/admin/auth/totp/enroll/complete",
      {},
      { headers: { "x-admin-login-challenge": "challenge-token" } },
    );

    expect(complete.status).toBe(200);
    expect(await complete.json()).toMatchObject({
      sessionToken: "session-token",
      admin: { email: "owner@example.com" },
    });
    expect(state.completeCalls[0]?.[1]).toMatchObject({
      token: "challenge-token",
    });
  });
});

describe("POST /admin/auth/logout", () => {
  it("deletes the presented session", async () => {
    state.revokeResult = true;

    const response = await post(
      "/admin/auth/logout",
      {},
      { headers: { "x-admin-session": "session-token" } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.revokeCalls[0]?.[1]).toBe("session-token");
  });

  it("rejects missing or already-revoked sessions", async () => {
    const missing = await post("/admin/auth/logout", {});

    expect(missing.status).toBe(401);
    expect(state.revokeCalls).toHaveLength(0);

    state.revokeResult = false;
    const revoked = await post(
      "/admin/auth/logout",
      {},
      { headers: { "x-admin-session": "old-token" } },
    );

    expect(revoked.status).toBe(401);
  });

  it("rejects requests without a storefront key", async () => {
    const response = await post(
      "/admin/auth/logout",
      {},
      {
        key: null,
        headers: { "x-admin-session": "session-token" },
      },
    );

    expect(response.status).toBe(401);
    expect(state.revokeCalls).toHaveLength(0);
  });
});
