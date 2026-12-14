import { NextResponse } from "next/server";
import { callAdminAuthApi } from "./adminAuthApi";
import {
  clearAdminLoginChallengeCookie,
  getAdminLoginChallengeToken,
} from "./adminLoginChallenge";
import { setAdminSessionCookie } from "./adminSession";
import {
  publicAdminSessionPayload,
  readAdminSessionApiPayload,
} from "./adminSessionPayload";
import { NO_STORE_HEADERS, readApiJson } from "./authApi";
import {
  createInMemoryRateLimiter,
  getVisitorIp,
  isSameOriginRequest,
} from "./requestGuards";

export type AdminChallengeBffMode =
  | "session"
  | "session_with_remaining"
  | "confirm";

export type AdminChallengeBffLimiter = ReturnType<
  typeof createInMemoryRateLimiter
>;

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export async function handleAdminChallengeBffRequest(
  request: Request,
  options: {
    apiPath: string;
    limiter: AdminChallengeBffLimiter;
    mode: AdminChallengeBffMode;
    readCode?: boolean;
  },
): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return jsonNoStore({ error: "Forbidden" }, 403);
  }

  const visitorIp = getVisitorIp(request);
  const decision = options.limiter.check(visitorIp ?? "unknown");

  if (!decision.allowed) {
    return jsonNoStore(
      { error: "Too many requests. Please try again shortly." },
      429,
    );
  }

  let body: Record<string, unknown> = {};

  if (options.readCode) {
    const parsed: unknown = await request.json().catch(() => null);

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return jsonNoStore({ error: "Invalid request." }, 400);
    }

    body = parsed as Record<string, unknown>;
  }

  const challengeToken = await getAdminLoginChallengeToken();

  if (!challengeToken) {
    const response = jsonNoStore(
      {
        error: "Your sign-in has expired. Sign in again.",
        code: "challenge_expired",
      },
      401,
    );
    clearAdminLoginChallengeCookie(response);
    return response;
  }

  try {
    const response = await callAdminAuthApi(options.apiPath, {
      method: "POST",
      visitorIp,
      challengeToken,
      body: options.readCode ? { code: body.code } : {},
    });
    const data = await readApiJson(response);

    if (response.ok) {
      if (options.mode === "confirm") {
        const recoveryCodes =
          typeof data === "object" && data !== null
            ? (data as { recoveryCodes?: unknown }).recoveryCodes
            : null;

        if (
          !Array.isArray(recoveryCodes) ||
          recoveryCodes.some((code) => typeof code !== "string")
        ) {
          return jsonNoStore(
            { error: "Sign-in is temporarily unavailable." },
            502,
          );
        }

        return jsonNoStore({ recoveryCodes }, 200);
      }

      const payload = readAdminSessionApiPayload(data);

      if (!payload) {
        return jsonNoStore(
          { error: "Sign-in is temporarily unavailable." },
          502,
        );
      }

      const publicPayload: Record<string, unknown> =
        publicAdminSessionPayload(payload);

      if (options.mode === "session_with_remaining") {
        const remaining =
          typeof data === "object" && data !== null
            ? (data as { remainingRecoveryCodes?: unknown })
                .remainingRecoveryCodes
            : null;
        publicPayload.remainingRecoveryCodes =
          typeof remaining === "number" && Number.isFinite(remaining)
            ? remaining
            : 0;
      }

      const nextResponse = jsonNoStore(publicPayload, 200);
      setAdminSessionCookie(nextResponse, payload.sessionToken);
      clearAdminLoginChallengeCookie(nextResponse);
      return nextResponse;
    }

    const nextResponse = NextResponse.json(data, {
      status: response.status,
      headers: NO_STORE_HEADERS,
    });
    const destroyed =
      response.headers.get("x-admin-challenge-destroyed") === "1";
    const expired =
      typeof data === "object" &&
      data !== null &&
      (data as { code?: unknown }).code === "challenge_expired";

    if (destroyed || expired) {
      clearAdminLoginChallengeCookie(nextResponse);
    }

    return nextResponse;
  } catch {
    return jsonNoStore(
      { error: "Sign-in is temporarily unavailable." },
      502,
    );
  }
}
