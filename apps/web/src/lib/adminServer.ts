import { headers } from "next/headers";
import type { AdminMe } from "./adminApi";
import { callAdminAuthApi } from "./adminAuthApi";
import { getAdminLoginChallengeToken } from "./adminLoginChallenge";
import { getAdminSessionToken } from "./adminSession";
import { readApiJson } from "./authApi";
import { getVisitorIp } from "./requestGuards";

export type AdminChallengeInfo = {
  purpose: "verify" | "enroll";
  email: string;
  expiresAt: string;
};

export type AdminEnrollmentSetupInfo = {
  secret: string;
  otpauthUri: string;
  issuer: string;
  account: string;
  expiresAt: string;
};

async function visitorIpFromRequestHeaders(): Promise<string | null> {
  try {
    return getVisitorIp({ headers: await headers() });
  } catch {
    return null;
  }
}

function isAdminMe(value: unknown): value is AdminMe {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.id === "string" &&
    typeof candidate.email === "string" &&
    (candidate.name === null || typeof candidate.name === "string") &&
    (candidate.role === "owner" || candidate.role === "staff")
  );
}

export async function getCurrentAdmin(options: {
  timeoutMs?: number;
} = {}): Promise<AdminMe | null> {
  const token = await getAdminSessionToken();

  if (!token) {
    return null;
  }

  try {
    const response = await callAdminAuthApi("/admin/me", {
      sessionToken: token,
      visitorIp: await visitorIpFromRequestHeaders(),
      timeoutMs: options.timeoutMs,
    });

    if (!response.ok) {
      return null;
    }

    const data = await readApiJson(response);

    return isAdminMe(data) ? data : null;
  } catch {
    return null;
  }
}

export async function getAdminLoginChallengeInfo(): Promise<
  AdminChallengeInfo | null
> {
  const token = await getAdminLoginChallengeToken();

  if (!token) {
    return null;
  }

  try {
    const response = await callAdminAuthApi("/admin/auth/totp/context", {
      challengeToken: token,
      visitorIp: await visitorIpFromRequestHeaders(),
      timeoutMs: 5_000,
    });

    if (!response.ok) {
      return null;
    }

    const data = await readApiJson(response);

    if (typeof data !== "object" || data === null) {
      return null;
    }

    const candidate = data as Record<string, unknown>;

    if (
      (candidate.purpose !== "verify" &&
        candidate.purpose !== "enroll") ||
      typeof candidate.email !== "string" ||
      typeof candidate.expiresAt !== "string"
    ) {
      return null;
    }

    return {
      purpose: candidate.purpose,
      email: candidate.email,
      expiresAt: candidate.expiresAt,
    };
  } catch {
    return null;
  }
}

export async function getAdminEnrollmentSetupInfo(): Promise<
  AdminEnrollmentSetupInfo | null
> {
  const token = await getAdminLoginChallengeToken();

  if (!token) {
    return null;
  }

  try {
    const response = await callAdminAuthApi(
      "/admin/auth/totp/enroll/start",
      {
        challengeToken: token,
        visitorIp: await visitorIpFromRequestHeaders(),
        timeoutMs: 5_000,
      },
    );

    if (!response.ok) {
      return null;
    }

    const data = await readApiJson(response);

    if (typeof data !== "object" || data === null) {
      return null;
    }

    const candidate = data as Record<string, unknown>;

    if (
      typeof candidate.secret !== "string" ||
      typeof candidate.otpauthUri !== "string" ||
      typeof candidate.issuer !== "string" ||
      typeof candidate.account !== "string" ||
      typeof candidate.expiresAt !== "string"
    ) {
      return null;
    }

    return {
      secret: candidate.secret,
      otpauthUri: candidate.otpauthUri,
      issuer: candidate.issuer,
      account: candidate.account,
      expiresAt: candidate.expiresAt,
    };
  } catch {
    return null;
  }
}

export async function isAdminPasswordTokenValid(
  token: string,
): Promise<boolean> {
  try {
    const response = await callAdminAuthApi(
      "/admin/auth/reset-password/validate",
      {
        method: "POST",
        visitorIp: await visitorIpFromRequestHeaders(),
        body: { token },
      },
    );

    if (!response.ok) {
      return false;
    }

    const data = await readApiJson(response);

    return (
      typeof data === "object" &&
      data !== null &&
      (data as { valid?: unknown }).valid === true
    );
  } catch {
    return false;
  }
}
