import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  findAdminByAdminSession: vi.fn(),
  loginAdmin: vi.fn(),
  requestAdminPasswordReset: vi.fn(),
  validateAdminPasswordToken: vi.fn(),
  resetAdminPassword: vi.fn(),
  revokeAdminSession: vi.fn(),
  getAdminChallengeContext: vi.fn(),
  getAdminTotpEnrollmentSetup: vi.fn(),
  verifyAdminTotpLogin: vi.fn(),
  useAdminRecoveryCode: vi.fn(),
  confirmAdminTotpEnrollment: vi.fn(),
  completeAdminEnrollmentLogin: vi.fn(),
  readStoreSettings: vi.fn(),
}));

vi.mock("../src/config/env", () => ({
  env: {
    NODE_ENV: "test",
    APP_ENV: "development",
    PORT: 4000,
    DATABASE_URL: "postgres://localhost/test",
    STOREFRONT_API_KEY: "test-storefront-key",
    WEB_ORIGIN: "http://localhost:3000",
  },
}));

vi.mock("../src/lib/adminAuthService", () => ({
  findAdminByAdminSession: state.findAdminByAdminSession,
  loginAdmin: state.loginAdmin,
  requestAdminPasswordReset: state.requestAdminPasswordReset,
  validateAdminPasswordToken: state.validateAdminPasswordToken,
  resetAdminPassword: state.resetAdminPassword,
  revokeAdminSession: state.revokeAdminSession,
  getAdminChallengeContext: state.getAdminChallengeContext,
  getAdminTotpEnrollmentSetup: state.getAdminTotpEnrollmentSetup,
  verifyAdminTotpLogin: state.verifyAdminTotpLogin,
  useAdminRecoveryCode: state.useAdminRecoveryCode,
  confirmAdminTotpEnrollment: state.confirmAdminTotpEnrollment,
  completeAdminEnrollmentLogin: state.completeAdminEnrollmentLogin,
}));

vi.mock("../src/lib/storeSettings", () => ({
  readStoreSettings: state.readStoreSettings,
}));

vi.mock("../src/emails/sender", () => ({
  getEmailSender: () => ({
    name: "log",
    send: vi.fn(async () => ({ providerMessageId: "pm_test" })),
  }),
}));

vi.mock("../src/db/client", () => {
  function insertBuilder() {
    const builder = {
      values() {
        return {
          onConflictDoUpdate: async () => undefined,
          then(
            resolve: (value: undefined) => unknown,
            reject: (reason: unknown) => unknown,
          ) {
            return Promise.resolve(undefined).then(resolve, reject);
          },
        };
      },
    };

    return builder;
  }

  return {
    db: {
      transaction: async (
        callback: (tx: { insert: typeof insertBuilder }) => unknown,
      ) => callback({ insert: insertBuilder }),
    },
    connection: null,
  };
});

import { adminAuthRouter } from "../src/routes/adminAuth";
import { adminProductsRouter } from "../src/routes/adminProducts";
import { adminSettingsRouter } from "../src/routes/adminSettings";

let server: Server;
let baseUrl: string;

const ADMIN = {
  id: "admin-1",
  email: "admin@example.com",
  name: "Admin",
  role: "owner" as const,
};

const STORE_SETTINGS = {
  store_name: "Test Store",
  phone: "",
  email: "",
  delivery_fee_cents: 19900,
  free_delivery_threshold_cents: null,
  show_financing: false,
  store_open: true,
};

async function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function patch(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, { headers });
}

beforeEach(async () => {
  state.findAdminByAdminSession.mockReset();
  state.findAdminByAdminSession.mockImplementation(
    async (_database: unknown, token: unknown) =>
      token === "session-token"
        ? {
            admin: ADMIN,
            sessionId: "session-1",
          }
        : null,
  );
  state.loginAdmin.mockReset();
  state.requestAdminPasswordReset.mockReset();
  state.validateAdminPasswordToken.mockReset();
  state.resetAdminPassword.mockReset();
  state.revokeAdminSession.mockReset();
  state.getAdminChallengeContext.mockReset();
  state.getAdminChallengeContext.mockResolvedValue(null);
  state.getAdminTotpEnrollmentSetup.mockReset();
  state.getAdminTotpEnrollmentSetup.mockResolvedValue(null);
  state.verifyAdminTotpLogin.mockReset();
  state.verifyAdminTotpLogin.mockResolvedValue({
    ok: false,
    reason: "invalid_code",
  });
  state.useAdminRecoveryCode.mockReset();
  state.useAdminRecoveryCode.mockResolvedValue({
    ok: false,
    reason: "invalid_code",
  });
  state.confirmAdminTotpEnrollment.mockReset();
  state.confirmAdminTotpEnrollment.mockResolvedValue({
    ok: false,
    reason: "invalid_code",
  });
  state.completeAdminEnrollmentLogin.mockReset();
  state.completeAdminEnrollmentLogin.mockResolvedValue({
    ok: false,
    reason: "challenge_invalid",
  });
  state.readStoreSettings.mockReset();
  state.readStoreSettings.mockResolvedValue(STORE_SETTINGS);

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/admin", adminAuthRouter);
  app.use("/admin", adminProductsRouter);
  app.use("/admin", adminSettingsRouter);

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
});

describe("admin auth route mounting regression", () => {
  it("returns 404 for the removed OTP request route", async () => {
    const response = await post("/admin/auth/otp/request", {
      email: "admin@example.com",
    });

    expect(response.status).toBe(404);
  });

  it("does not serve the removed code routes", async () => {
    for (const path of [
      "/admin/auth/code/request",
      "/admin/auth/code/verify",
    ]) {
      const response = await post(path, {
        email: "admin@example.com",
      });

      expect([401, 404]).toContain(response.status);
    }
  });

  it("rejects a bearer token on GET /admin/me", async () => {
    const response = await get("/admin/me", {
      authorization: "Bearer any-token",
    });

    expect(response.status).toBe(401);
  });

  it("rejects a bearer token on GET /admin/products", async () => {
    const response = await get("/admin/products", {
      authorization: "Bearer any-token",
    });

    expect(response.status).toBe(401);
  });

  it("accepts a valid x-admin-session for GET /admin/me", async () => {
    const response = await get("/admin/me", {
      "x-admin-session": "session-token",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      email: "admin@example.com",
      role: "owner",
    });
  });

  it("accepts a valid x-admin-session for a write route", async () => {
    const response = await patch(
      "/admin/settings",
      { store_open: true },
      { "x-admin-session": "session-token" },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      store_open: true,
    });
  });

  it("rejects a zero or negative delivery fee", async () => {
    for (const deliveryFeeCents of [0, -100]) {
      const response = await patch(
        "/admin/settings",
        { delivery_fee_cents: deliveryFeeCents },
        { "x-admin-session": "session-token" },
      );
      const body = (await response.json()) as {
        fields?: Record<string, string>;
      };

      expect(response.status).toBe(400);
      expect(body.fields?.delivery_fee_cents).toBe(
        "Delivery fee must be above 0.",
      );
    }
  });

  it("requires the storefront key on anonymous auth endpoints", async () => {
    const responses = await Promise.all([
      post("/admin/auth/login", {
        email: "admin@example.com",
        password: "a-strong-password",
      }),
      post("/admin/auth/forgot-password", {
        email: "admin@example.com",
      }),
      post("/admin/auth/reset-password/validate", {
        token: "a-token",
      }),
      post("/admin/auth/reset-password", {
        token: "a-token",
        password: "a-strong-password",
      }),
      post(
        "/admin/auth/logout",
        {},
        { "x-admin-session": "session-token" },
      ),
      post("/admin/auth/totp/verify", { code: "123456" }),
      post("/admin/auth/totp/recovery", { code: "ABCDEFGHJK" }),
      post("/admin/auth/totp/enroll/confirm", { code: "123456" }),
      post("/admin/auth/totp/enroll/complete", {}),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
    }

    const anonymousGets = await Promise.all([
      get("/admin/auth/totp/context"),
      get("/admin/auth/totp/enroll/start"),
    ]);

    for (const response of anonymousGets) {
      expect(response.status).toBe(401);
    }

    expect(state.loginAdmin).not.toHaveBeenCalled();
    expect(state.requestAdminPasswordReset).not.toHaveBeenCalled();
    expect(state.validateAdminPasswordToken).not.toHaveBeenCalled();
    expect(state.resetAdminPassword).not.toHaveBeenCalled();
    expect(state.revokeAdminSession).not.toHaveBeenCalled();
    expect(state.verifyAdminTotpLogin).not.toHaveBeenCalled();
    expect(state.useAdminRecoveryCode).not.toHaveBeenCalled();
    expect(state.confirmAdminTotpEnrollment).not.toHaveBeenCalled();
    expect(state.completeAdminEnrollmentLogin).not.toHaveBeenCalled();
  });

  it("keeps protected admin routes protected", async () => {
    const response = await get("/admin/products");

    expect(response.status).toBe(401);
  });

  it("rejects challenge-cookie-only and challenge-token headers on admin routes", async () => {
    const responses = await Promise.all([
      get("/admin/me", {
        "x-admin-login-challenge": "challenge-token",
      }),
      get("/admin/products", {
        "x-admin-login-challenge": "challenge-token",
      }),
      get("/admin/me", {
        "x-admin-session": "challenge-token",
      }),
      get("/admin/products", {
        "x-admin-session": "challenge-token",
      }),
      get("/admin/products", {
        cookie: "zf_admin_login_challenge=challenge-token",
      }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
    }
  });
});
