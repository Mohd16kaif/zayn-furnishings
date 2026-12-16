import type { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { normalizeAdminEmail } from "./adminAuth";
import { rateLimitVisitorKey } from "./storefrontAccess";

export const ADMIN_LOGIN_IP_LIMIT = 30;
export const ADMIN_LOGIN_IP_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_LOGIN_EMAIL_LIMIT = 15;
export const ADMIN_LOGIN_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_FORGOT_IP_LIMIT = 10;
export const ADMIN_FORGOT_IP_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_FORGOT_EMAIL_LIMIT = 5;
export const ADMIN_FORGOT_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_RESET_IP_LIMIT = 20;
export const ADMIN_RESET_IP_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_TOTP_IP_LIMIT = 120;
export const ADMIN_TOTP_IP_WINDOW_MS = 15 * 60 * 1000;

const RATE_LIMIT_MESSAGE = {
  error: "Too many requests. Please try again later.",
};

function emailKey(prefix: string) {
  return (req: Request): string => {
    const email = normalizeAdminEmail(
      (req.body as { email?: unknown } | undefined)?.email,
    );

    return `${prefix}:${email ?? "missing"}`;
  };
}

export const adminLoginIpRateLimiter = rateLimit({
  windowMs: ADMIN_LOGIN_IP_WINDOW_MS,
  limit: ADMIN_LOGIN_IP_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: RATE_LIMIT_MESSAGE,
});

export const adminLoginEmailRateLimiter = rateLimit({
  windowMs: ADMIN_LOGIN_EMAIL_WINDOW_MS,
  limit: ADMIN_LOGIN_EMAIL_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: emailKey("admin-login-email"),
  message: RATE_LIMIT_MESSAGE,
});

export const adminForgotPasswordIpRateLimiter = rateLimit({
  windowMs: ADMIN_FORGOT_IP_WINDOW_MS,
  limit: ADMIN_FORGOT_IP_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: RATE_LIMIT_MESSAGE,
});

export const adminForgotPasswordEmailRateLimiter = rateLimit({
  windowMs: ADMIN_FORGOT_EMAIL_WINDOW_MS,
  limit: ADMIN_FORGOT_EMAIL_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: emailKey("admin-forgot-email"),
  message: RATE_LIMIT_MESSAGE,
});

export const adminResetPasswordIpRateLimiter = rateLimit({
  windowMs: ADMIN_RESET_IP_WINDOW_MS,
  limit: ADMIN_RESET_IP_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: RATE_LIMIT_MESSAGE,
});

export const adminTotpIpRateLimiter = rateLimit({
  windowMs: ADMIN_TOTP_IP_WINDOW_MS,
  limit: ADMIN_TOTP_IP_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: RATE_LIMIT_MESSAGE,
});
