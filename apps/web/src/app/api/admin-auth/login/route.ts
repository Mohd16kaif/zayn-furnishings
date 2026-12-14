import { NextResponse } from "next/server";
import { NO_STORE_HEADERS, readApiJson } from "@/lib/authApi";
import { callAdminAuthApi } from "@/lib/adminAuthApi";
import { setAdminLoginChallengeCookie } from "@/lib/adminLoginChallenge";
import {
  createInMemoryRateLimiter,
  getVisitorIp,
  isSameOriginRequest,
} from "@/lib/requestGuards";

const limiter = createInMemoryRateLimiter(20);

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const visitorIp = getVisitorIp(request);
  const decision = limiter.check(visitorIp ?? "unknown");

  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(decision.retryAfterSeconds),
        },
      },
    );
  }

  const body: unknown = await request.json().catch(() => null);

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const response = await callAdminAuthApi("/admin/auth/login", {
      method: "POST",
      visitorIp,
      body,
    });
    const data = await readApiJson(response);

    if (response.status === 200) {
      if (typeof data !== "object" || data === null) {
        return NextResponse.json(
          { error: "Sign-in is temporarily unavailable." },
          { status: 502, headers: NO_STORE_HEADERS },
        );
      }

      const payload = data as {
        challengeToken?: unknown;
        purpose?: unknown;
      };
      const purpose = payload.purpose;

      if (
        typeof payload.challengeToken !== "string" ||
        (purpose !== "verify" && purpose !== "enroll")
      ) {
        return NextResponse.json(
          { error: "Sign-in is temporarily unavailable." },
          { status: 502, headers: NO_STORE_HEADERS },
        );
      }

      const nextResponse = NextResponse.json(
        { next: purpose },
        { status: 200, headers: NO_STORE_HEADERS },
      );

      setAdminLoginChallengeCookie(
        nextResponse,
        payload.challengeToken,
      );

      return nextResponse;
    }

    return NextResponse.json(data, {
      status: response.status,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return NextResponse.json(
      { error: "Sign-in is temporarily unavailable." },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
