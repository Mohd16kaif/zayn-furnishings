import {
  generateSessionToken,
  hashSessionToken,
} from "./sessionTokens";

export const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ADMIN_SESSION_LAST_USED_TOUCH_MS = 5 * 60 * 1000;
export const ADMIN_USER_AGENT_MAX_LENGTH = 255;
export const ADMIN_LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const ADMIN_LOGIN_LOCK_MS = 15 * 60 * 1000;
export const ADMIN_PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
export const ADMIN_PASSWORD_SET_TTL_MS = 24 * 60 * 60 * 1000;
export const ADMIN_LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS = 5;

export function normalizeAdminEmail(email: unknown): string | null {
  if (typeof email !== "string") {
    return null;
  }

  const normalized = email.trim().toLowerCase();

  return normalized === "" ? null : normalized;
}

export function adminSessionExpiry(now: Date): Date {
  return new Date(now.getTime() + ADMIN_SESSION_TTL_MS);
}

export function generateAdminPasswordToken(): string {
  return generateSessionToken();
}

export function hashAdminPasswordToken(token: string): string {
  return hashSessionToken(token);
}

export function generateAdminLoginChallengeToken(): string {
  return generateSessionToken();
}

export function hashAdminLoginChallengeToken(token: string): string {
  return hashSessionToken(token);
}

export {
  generateSessionToken as generateAdminSessionToken,
  hashSessionToken as hashAdminSessionToken,
};
