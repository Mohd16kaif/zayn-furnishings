import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { env } from "../src/config/env";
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

async function stopServer(): Promise<void> {
  if (server) {
    const current = server;
    server = null;
    await new Promise<void>((resolve, reject) => {
      current.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}

afterEach(stopServer);

async function postFromVisitor(
  email: string,
  visitorIp: string,
  storefrontKey: string | null = "test-storefront-key",
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "10.0.0.5",
    "x-visitor-ip": visitorIp,
  };

  if (storefrontKey) {
    headers["x-storefront-key"] = storefrontKey;
  }

  return fetch(`${baseUrl}/test`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email }),
  });
}

describe("admin visitor IP rate-limit keys", () => {
  const previousKey = env.STOREFRONT_API_KEY;
  const visitorLimiters = [
    {
      name: "login",
      limiter: adminLoginIpRateLimiter,
      limit: ADMIN_LOGIN_IP_LIMIT,
    },
    {
      name: "forgot-password",
      limiter: adminForgotPasswordIpRateLimiter,
      limit: ADMIN_FORGOT_IP_LIMIT,
    },
    {
      name: "reset-password",
      limiter: adminResetPasswordIpRateLimiter,
      limit: ADMIN_RESET_IP_LIMIT,
    },
    {
      name: "TOTP",
      limiter: adminTotpIpRateLimiter,
      limit: ADMIN_TOTP_IP_LIMIT,
    },
  ];

  it.each(visitorLimiters)(
    "gives two visitor IPs separate buckets for the $name limiter",
    async ({ limiter, limit }) => {
      (env as { STOREFRONT_API_KEY?: string }).STOREFRONT_API_KEY =
        "test-storefront-key";

      try {
        await start(limiter);
        const visitorA = `203.0.113.${100 + Math.floor(Math.random() * 50)}`;
        const visitorB = `203.0.113.${150 + Math.floor(Math.random() * 50)}`;

        for (let index = 0; index < limit; index += 1) {
          expect(
            (await postFromVisitor(unique("visitor"), visitorA)).status,
          ).toBe(200);
        }

        expect(
          (await postFromVisitor(unique("visitor"), visitorA)).status,
        ).toBe(429);
        expect(
          (await postFromVisitor(unique("visitor"), visitorB)).status,
        ).toBe(200);
        expect(
          (
            await postFromVisitor(
              unique("visitor"),
              visitorA,
              null,
            )
          ).status,
        ).toBe(200);
      } finally {
        (env as { STOREFRONT_API_KEY?: string }).STOREFRONT_API_KEY =
          previousKey;
      }
    },
  );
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
