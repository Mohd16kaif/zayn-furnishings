import { Router, type Request, type Response } from "express";
import { env } from "../config/env";
import { db } from "../db/client";
import { sendAdminPasswordResetEmail } from "../emails/adminPasswordReset";
import {
  ADMIN_PASSWORD_RESET_TTL_MS,
  normalizeAdminEmail,
} from "../lib/adminAuth";
import {
  adminForgotPasswordEmailRateLimiter,
  adminForgotPasswordIpRateLimiter,
  adminLoginEmailRateLimiter,
  adminLoginIpRateLimiter,
  adminResetPasswordIpRateLimiter,
} from "../lib/adminAuthRateLimits";
import {
  loginAdmin,
  requestAdminPasswordReset,
  resetAdminPassword,
  revokeAdminSession,
  validateAdminPasswordToken,
} from "../lib/adminAuthService";
import {
  readStoreSettings,
  storeDisplayName,
} from "../lib/storeSettings";
import {
  requestVisitorIp,
  storefrontKeyMatches,
} from "../lib/storefrontAccess";
import { requireAdmin } from "../middleware/requireAdmin";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORGOT_RESPONSE_MIN_MS = 150;

const GENERIC_LOGIN_FAILURE = {
  error: "Email or password is wrong",
};

const GENERIC_FORGOT_RESPONSE = {
  message:
    "If this email has an admin account, we sent a reset link.",
};

const INVALID_RESET_TOKEN_MESSAGE =
  "This password reset link is invalid or expired.";

const UNAUTHORIZED = { error: "Unauthorized" };

export const adminAuthRouter = Router();

function requireStorefrontKey(
  req: Request,
  res: Response,
  next: () => void,
): void {
  res.set("Cache-Control", "no-store");

  if (!storefrontKeyMatches(req)) {
    res.status(401).json(UNAUTHORIZED);
    return;
  }

  next();
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function padForgotResponse(startedAt: number): Promise<void> {
  const elapsed = Date.now() - startedAt;

  if (elapsed < FORGOT_RESPONSE_MIN_MS) {
    await wait(FORGOT_RESPONSE_MIN_MS - elapsed);
  }
}

adminAuthRouter.post(
  "/auth/login",
  requireStorefrontKey,
  adminLoginIpRateLimiter,
  adminLoginEmailRateLimiter,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(401).json(GENERIC_LOGIN_FAILURE);
      return;
    }

    const body =
      (req.body as { email?: unknown; password?: unknown } | undefined) ??
      {};

    try {
      const result = await loginAdmin(db, {
        email: normalizeAdminEmail(body.email),
        password: body.password,
        requestedIp: requestVisitorIp(req),
        userAgent: req.get("user-agent") ?? null,
      });

      if (!result.ok) {
        res.status(401).json(GENERIC_LOGIN_FAILURE);
        return;
      }

      res.json({
        sessionToken: result.sessionToken,
        expiresAt: result.expiresAt.toISOString(),
        admin: {
          email: result.admin.email,
          name: result.admin.name,
          role: result.admin.role,
        },
      });
    } catch (error) {
      console.error(
        "Admin password login failed:",
        error instanceof Error ? error.name : "unknown_error",
      );

      res.status(401).json(GENERIC_LOGIN_FAILURE);
    }
  },
);

adminAuthRouter.post(
  "/auth/forgot-password",
  requireStorefrontKey,
  adminForgotPasswordIpRateLimiter,
  adminForgotPasswordEmailRateLimiter,
  async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const email = normalizeAdminEmail(
      (req.body as { email?: unknown } | undefined)?.email,
    );

    try {
      if (db) {
        let storeName = "";

        try {
          storeName = storeDisplayName(await readStoreSettings(db));
        } catch {
          storeName = "";
        }

        if (email && EMAIL_PATTERN.test(email)) {
          const result = await requestAdminPasswordReset(db, {
            email,
            requestedIp: requestVisitorIp(req),
          });

          if (result.requested && result.token && result.admin) {
            if (storeName) {
              const origin = env.WEB_ORIGIN.replace(/\/+$/, "");
              const resetUrl = `${origin}/admin/reset-password?token=${encodeURIComponent(
                result.token,
              )}`;

              void sendAdminPasswordResetEmail({
                to: result.admin.email,
                resetUrl,
                expiresMinutes:
                  ADMIN_PASSWORD_RESET_TTL_MS / (60 * 1000),
                storeName,
                requestedIp: requestVisitorIp(req),
              });
            } else {
              console.error(
                "Admin password reset email failed: store_settings_unavailable",
              );
            }
          }
        }
      }
    } catch (error) {
      console.error(
        "Admin password reset request failed:",
        error instanceof Error ? error.name : "unknown_error",
      );
    }

    await padForgotResponse(startedAt);
    res.status(200).json(GENERIC_FORGOT_RESPONSE);
  },
);

adminAuthRouter.post(
  "/auth/reset-password/validate",
  requireStorefrontKey,
  async (req: Request, res: Response) => {
    const token = (req.body as { token?: unknown } | undefined)?.token;

    if (!db) {
      res.json({ valid: false });
      return;
    }

    try {
      const valid = await validateAdminPasswordToken(db, token);
      res.json({ valid: Boolean(valid) });
    } catch (error) {
      console.error(
        "Admin password reset token validation failed:",
        error instanceof Error ? error.name : "unknown_error",
      );
      res.json({ valid: false });
    }
  },
);

adminAuthRouter.post(
  "/auth/reset-password",
  requireStorefrontKey,
  adminResetPasswordIpRateLimiter,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(503).json({
        error: "Password reset is temporarily unavailable.",
      });
      return;
    }

    const body =
      (req.body as { token?: unknown; password?: unknown } | undefined) ??
      {};

    try {
      const result = await resetAdminPassword(db, {
        token: body.token,
        password: body.password,
        requestedIp: requestVisitorIp(req),
      });

      if (!result.ok) {
        if (result.reason === "invalid_password") {
          res.status(400).json({
            error: result.message,
            code: "invalid_password",
          });
          return;
        }

        res.status(400).json({
          error: INVALID_RESET_TOKEN_MESSAGE,
          code: "invalid_token",
        });
        return;
      }

      res.json({ message: "Password updated" });
    } catch (error) {
      console.error(
        "Admin password reset failed:",
        error instanceof Error ? error.name : "unknown_error",
      );

      res.status(503).json({
        error: "Password reset is temporarily unavailable.",
      });
    }
  },
);

adminAuthRouter.all(
  "/auth/otp/request",
  (_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  },
);

adminAuthRouter.get(
  "/me",
  requireAdmin,
  (req: Request, res: Response) => {
    if (!req.admin) {
      res.status(401).json(UNAUTHORIZED);
      return;
    }

    res.set("Cache-Control", "no-store");
    res.json(req.admin);
  },
);

adminAuthRouter.post(
  "/auth/logout",
  requireStorefrontKey,
  async (req: Request, res: Response) => {
    const sessionToken = req.get("x-admin-session")?.trim();

    if (!db || !sessionToken) {
      res.status(401).json(UNAUTHORIZED);
      return;
    }

    try {
      const revoked = await revokeAdminSession(db, sessionToken);

      if (!revoked) {
        res.status(401).json(UNAUTHORIZED);
        return;
      }

      res.json({ ok: true });
    } catch (error) {
      console.error(
        "Admin logout failed:",
        error instanceof Error ? error.name : "unknown_error",
      );

      res.status(401).json(UNAUTHORIZED);
    }
  },
);
