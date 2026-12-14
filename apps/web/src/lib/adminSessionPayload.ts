export type AdminSessionApiPayload = {
  sessionToken: string;
  expiresAt: string | null;
  admin: {
    email: string | null;
    name: string | null;
    role: string | null;
  };
};

export function readAdminSessionApiPayload(
  data: unknown,
): AdminSessionApiPayload | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return null;
  }

  const record = data as {
    sessionToken?: unknown;
    expiresAt?: unknown;
    admin?: unknown;
  };

  if (typeof record.sessionToken !== "string" || !record.sessionToken) {
    return null;
  }

  const admin =
    typeof record.admin === "object" && record.admin !== null
      ? (record.admin as {
          email?: unknown;
          name?: unknown;
          role?: unknown;
        })
      : null;

  return {
    sessionToken: record.sessionToken,
    expiresAt:
      typeof record.expiresAt === "string" ? record.expiresAt : null,
    admin: {
      email: typeof admin?.email === "string" ? admin.email : null,
      name: typeof admin?.name === "string" ? admin.name : null,
      role: typeof admin?.role === "string" ? admin.role : null,
    },
  };
}

export function publicAdminSessionPayload(
  payload: AdminSessionApiPayload,
): {
  admin: AdminSessionApiPayload["admin"];
  expiresAt: string | null;
} {
  return {
    admin: payload.admin,
    expiresAt: payload.expiresAt,
  };
}
