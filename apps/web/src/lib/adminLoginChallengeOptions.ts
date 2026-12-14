export const ADMIN_LOGIN_CHALLENGE_COOKIE_NAME =
  "zf_admin_login_challenge";
export const ADMIN_LOGIN_CHALLENGE_MAX_AGE_SECONDS = 5 * 60;

export function adminLoginChallengeCookieOptions(
  nodeEnv: string | undefined = process.env.NODE_ENV,
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: nodeEnv === "production",
    path: "/",
    maxAge: ADMIN_LOGIN_CHALLENGE_MAX_AGE_SECONDS,
  };
}
