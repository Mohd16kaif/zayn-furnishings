import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import {
  ADMIN_LOGIN_CHALLENGE_COOKIE_NAME,
  adminLoginChallengeCookieOptions,
} from "./adminLoginChallengeOptions";

export {
  ADMIN_LOGIN_CHALLENGE_COOKIE_NAME,
  ADMIN_LOGIN_CHALLENGE_MAX_AGE_SECONDS,
  adminLoginChallengeCookieOptions,
} from "./adminLoginChallengeOptions";

/** Server-only challenge cookie helpers. Never import in client code. */
export async function getAdminLoginChallengeToken(): Promise<string | null> {
  const cookieStore = await cookies();

  return (
    cookieStore.get(ADMIN_LOGIN_CHALLENGE_COOKIE_NAME)?.value ?? null
  );
}

export function setAdminLoginChallengeCookie(
  response: NextResponse,
  token: string,
): void {
  response.cookies.set(
    ADMIN_LOGIN_CHALLENGE_COOKIE_NAME,
    token,
    adminLoginChallengeCookieOptions(),
  );
}

export function clearAdminLoginChallengeCookie(
  response: NextResponse,
): void {
  response.cookies.set(ADMIN_LOGIN_CHALLENGE_COOKIE_NAME, "", {
    ...adminLoginChallengeCookieOptions(),
    maxAge: 0,
  });
}
