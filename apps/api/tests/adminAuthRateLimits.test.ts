import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADMIN_FORGOT_EMAIL_LIMIT,
  ADMIN_FORGOT_IP_LIMIT,
  ADMIN_LOGIN_EMAIL_LIMIT,
  ADMIN_LOGIN_IP_LIMIT,
  ADMIN_RESET_IP_LIMIT,
  ADMIN_TOTP_IP_LIMIT,
  adminForgotPasswordEmailRateLimiter,
  adminForgotPasswordIpRateLimiter,
  adminLoginEmailRateLimiter,
  adminLoginIpRateLimiter,
  adminResetPasswordIpRateLimiter,
  adminTotpIpRateLimiter,
} from "../src/lib/adminAuthRateLimits";

let server: Server | null = null;
let baseUrl = "";
let counter = 0;

async function start(limiter: express.RequestHandler): Promise<void> {
  const app = express();

  app.set("trust proxy", 1);
  app.use(express.json());
  app.post("/test", limiter, (_req, res) => {
    res.json({ ok: true });
  });

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}@example.com`;
}

async function post(email: string, ip: string): Promise<Response> {
  return fetch(`${baseUrl}/test`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({ email }),
  });
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
    server = null;
  }
});

describe("admin login rate limits", () => {
  it("limits login requests per IP", async () => {
    await start(adminLoginIpRateLimiter);
    const ip = `198.51.100.${counter % 200}`;

    for (let index = 0; index < ADMIN_LOGIN_IP_LIMIT; index += 1) {
      expect((await post(unique("ip"), ip)).status).toBe(200);
    }

    const limited = await post(unique("ip"), ip);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });

  it("limits login requests per email", async () => {
    await start(adminLoginEmailRateLimiter);
    const email = unique("login-email");

    for (let index = 0; index < ADMIN_LOGIN_EMAIL_LIMIT; index += 1) {
      expect(
        (await post(email, `198.51.100.${(counter + index) % 200}`))
          .status,
      ).toBe(200);
    }

    const limited = await post(email, `198.51.100.${counter % 200}`);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });
});

describe("admin forgot-password rate limits", () => {
  it("limits forgot-password requests per IP", async () => {
    await start(adminForgotPasswordIpRateLimiter);
    const ip = `198.51.100.${(counter + 10) % 200}`;

    for (let index = 0; index < ADMIN_FORGOT_IP_LIMIT; index += 1) {
      expect((await post(unique("forgot-ip"), ip)).status).toBe(200);
    }

    const limited = await post(unique("forgot-ip"), ip);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });

  it("limits forgot-password requests per email", async () => {
    await start(adminForgotPasswordEmailRateLimiter);
    const email = unique("forgot-email");

    for (let index = 0; index < ADMIN_FORGOT_EMAIL_LIMIT; index += 1) {
      expect(
        (await post(email, `198.51.100.${(counter + index + 20) % 200}`))
          .status,
      ).toBe(200);
    }

    const limited = await post(email, `198.51.100.${(counter + 30) % 200}`);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });
});

describe("admin TOTP rate limit", () => {
  it("limits second-step requests per IP", async () => {
    await start(adminTotpIpRateLimiter);
    const ip = `198.51.100.${(counter + 35) % 200}`;

    for (let index = 0; index < ADMIN_TOTP_IP_LIMIT; index += 1) {
      expect((await post(unique("totp-ip"), ip)).status).toBe(200);
    }

    const limited = await post(unique("totp-ip"), ip);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });
});

describe("admin reset-password rate limit", () => {
  it("limits reset requests per IP", async () => {
    await start(adminResetPasswordIpRateLimiter);
    const ip = `198.51.100.${(counter + 40) % 200}`;

    for (let index = 0; index < ADMIN_RESET_IP_LIMIT; index += 1) {
      expect((await post(unique("reset-ip"), ip)).status).toBe(200);
    }

    const limited = await post(unique("reset-ip"), ip);

    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({
      error: "Too many requests. Please try again later.",
    });
  });
});
