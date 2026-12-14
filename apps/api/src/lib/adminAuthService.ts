import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import {
  adminPasswordTokens,
  adminSessions,
  adminUsers,
  auditLog,
  type AdminPasswordToken,
  type AdminUser,
} from "../db/schema";
import {
  ADMIN_LOGIN_LOCK_MS,
  ADMIN_LOGIN_MAX_FAILED_ATTEMPTS,
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  ADMIN_SESSION_LAST_USED_TOUCH_MS,
  ADMIN_USER_AGENT_MAX_LENGTH,
  adminSessionExpiry,
  generateAdminPasswordToken,
  generateAdminSessionToken,
  hashAdminPasswordToken,
  hashAdminSessionToken,
  normalizeAdminEmail,
} from "./adminAuth";
import {
  hashPassword,
  validateAdminPassword,
  verifyPassword,
  verifyDummyPassword,
} from "./passwordHash";

export type AdminIdentity = {
  id: string;
  email: string;
  name: string | null;
  role: AdminUser["role"];
};

export type RequestAdminPasswordResetInput = {
  email: unknown;
  requestedIp: string | null;
};

export type RequestAdminPasswordResetResult =
  | {
      requested: false;
      token: null;
      admin: null;
      expiresAt: null;
    }
  | {
      requested: true;
      token: string;
      admin: AdminIdentity;
      expiresAt: Date;
    };

export type LoginAdminInput = {
  email: unknown;
  password: unknown;
  requestedIp: string | null;
  userAgent: string | null;
};

export type LoginAdminResult =
  | {
      ok: true;
      sessionToken: string;
      expiresAt: Date;
      admin: AdminIdentity;
    }
  | { ok: false };

export type AdminSessionLookup = {
  admin: AdminIdentity;
  sessionId: string;
};

export type AdminPasswordTokenValidation = {
  tokenId: string;
  adminId: string;
  purpose: AdminPasswordToken["purpose"];
  expiresAt: Date;
};

export type ResetAdminPasswordInput = {
  token: unknown;
  password: unknown;
  requestedIp?: string | null;
};

export type ResetAdminPasswordResult =
  | { ok: true; admin: AdminIdentity }
  | {
      ok: false;
      reason: "invalid_token";
    }
  | {
      ok: false;
      reason: "invalid_password";
      message: string;
    };

type TimeOptions = {
  now?: Date;
};

function toIdentity(admin: AdminUser): AdminIdentity {
  return {
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.role,
  };
}

function truncateUserAgent(value: string | null): string | null {
  return value ? value.slice(0, ADMIN_USER_AGENT_MAX_LENGTH) : null;
}

async function recordAuthAudit(
  database: Database,
  input: {
    adminUserId: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    details: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await database.insert(auditLog).values({
      adminUserId: input.adminUserId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      details: input.details,
    });
  } catch (error) {
    console.error(
      "Admin auth audit failed:",
      error instanceof Error ? error.name : "unknown_error",
    );
  }
}

async function findAdminByEmail(
  database: Database,
  email: string,
): Promise<AdminUser | null> {
  const [admin] = await database
    .select()
    .from(adminUsers)
    .where(sql`lower(${adminUsers.email}) = ${email}`)
    .limit(1);

  return admin ?? null;
}

export async function loginAdmin(
  database: Database,
  input: LoginAdminInput,
  options: TimeOptions = {},
): Promise<LoginAdminResult> {
  const now = options.now ?? new Date();
  const email = normalizeAdminEmail(input.email);
  const password =
    typeof input.password === "string" ? input.password : "";

  if (!email) {
    await verifyDummyPassword(password);
    await recordAuthAudit(database, {
      adminUserId: null,
      action: "admin.login.failed",
      entity: "admin_user",
      entityId: null,
      details: {
        method: "password",
        requestedIp: input.requestedIp,
        reason: "invalid_email",
      },
    });
    return { ok: false };
  }

  const admin = await findAdminByEmail(database, email);
  const storedHash = admin?.passwordHash ?? null;
  const passwordOk = storedHash
    ? await verifyPassword(password, storedHash)
    : await verifyDummyPassword(password);
  const isLocked = Boolean(
    admin?.lockedUntil && admin.lockedUntil.getTime() > now.getTime(),
  );

  if (
    admin &&
    !isLocked &&
    admin.isActive &&
    storedHash &&
    passwordOk
  ) {
    // A future second authentication step (for example an authenticator
    // code) belongs here, after password verification and before session
    // creation.
    const sessionToken = generateAdminSessionToken();
    const expiresAt = adminSessionExpiry(now);
    const userAgent = truncateUserAgent(input.userAgent);

    const loggedIn = await database.transaction(async (tx) => {
      await tx
        .update(adminUsers)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
        })
        .where(eq(adminUsers.id, admin.id));

      await tx.insert(adminSessions).values({
        adminUserId: admin.id,
        tokenHash: hashAdminSessionToken(sessionToken),
        expiresAt,
        lastUsedAt: now,
        createdIp: input.requestedIp,
        userAgent,
        createdAt: now,
      });

      await tx.insert(auditLog).values({
        adminUserId: admin.id,
        action: "admin.login",
        entity: "admin_user",
        entityId: admin.id,
        details: {
          method: "password",
          requestedIp: input.requestedIp,
        },
      });

      return true;
    });

    if (loggedIn) {
      return {
        ok: true,
        sessionToken,
        expiresAt,
        admin: toIdentity(admin),
      };
    }

    return { ok: false };
  }

  let reason: string;

  if (isLocked) {
    reason = "locked";
  } else if (!admin) {
    reason = "unknown";
  } else if (!admin.isActive) {
    reason = "inactive";
  } else if (!storedHash) {
    reason = "no_password";
  } else {
    reason = "invalid_password";
  }

  let failedLoginCount = admin?.failedLoginCount ?? 0;
  let lockedNow = false;

  if (admin && !isLocked) {
    const nowIso = now.toISOString();
    const lockUntilIso = new Date(
      now.getTime() + ADMIN_LOGIN_LOCK_MS,
    ).toISOString();
    const nextCount = sql<number>`CASE
      WHEN ${adminUsers.lockedUntil} IS NOT NULL
        AND ${adminUsers.lockedUntil} <= ${nowIso}::timestamptz
      THEN 1
      ELSE ${adminUsers.failedLoginCount} + 1
    END`;

    const [updated] = await database
      .update(adminUsers)
      .set({
        failedLoginCount: nextCount,
        lockedUntil: sql`CASE
          WHEN (${nextCount}) >= ${ADMIN_LOGIN_MAX_FAILED_ATTEMPTS}
          THEN ${lockUntilIso}::timestamptz
          ELSE NULL
        END`,
      })
      .where(eq(adminUsers.id, admin.id))
      .returning({
        failedLoginCount: adminUsers.failedLoginCount,
        lockedUntil: adminUsers.lockedUntil,
      });

    failedLoginCount = updated?.failedLoginCount ?? failedLoginCount;
    lockedNow = Boolean(updated?.lockedUntil);
  }

  await recordAuthAudit(database, {
    adminUserId: admin?.id ?? null,
    action: "admin.login.failed",
    entity: "admin_user",
    entityId: admin?.id ?? null,
    details: {
      method: "password",
      requestedIp: input.requestedIp,
      reason,
      failedLoginCount,
      locked: reason === "locked" || lockedNow,
    },
  });

  if (lockedNow && admin) {
    await recordAuthAudit(database, {
      adminUserId: admin.id,
      action: "admin.login.lockout",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        attempts: ADMIN_LOGIN_MAX_FAILED_ATTEMPTS,
        requestedIp: input.requestedIp,
      },
    });
  }

  return { ok: false };
}

export async function requestAdminPasswordReset(
  database: Database,
  input: RequestAdminPasswordResetInput,
  options: TimeOptions & { generateToken?: () => string } = {},
): Promise<RequestAdminPasswordResetResult> {
  const now = options.now ?? new Date();
  const email = normalizeAdminEmail(input.email);
  const token = (options.generateToken ?? generateAdminPasswordToken)();
  const tokenHash = hashAdminPasswordToken(token);

  if (!email) {
    return { requested: false, token: null, admin: null, expiresAt: null };
  }

  const [admin] = await database
    .select()
    .from(adminUsers)
    .where(
      and(
        eq(adminUsers.isActive, true),
        sql`lower(${adminUsers.email}) = ${email}`,
      ),
    )
    .limit(1);

  if (!admin) {
    return { requested: false, token: null, admin: null, expiresAt: null };
  }

  const expiresAt = new Date(now.getTime() + ADMIN_PASSWORD_RESET_TTL_MS);

  await database.transaction(async (tx) => {
    await tx
      .update(adminPasswordTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminPasswordTokens.adminUserId, admin.id),
          eq(adminPasswordTokens.purpose, "reset"),
          isNull(adminPasswordTokens.usedAt),
        ),
      );

    await tx.insert(adminPasswordTokens).values({
      adminUserId: admin.id,
      purpose: "reset",
      tokenHash,
      expiresAt,
      createdAt: now,
    });

    await tx.insert(auditLog).values({
      adminUserId: admin.id,
      action: "admin.password_reset.requested",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method: "reset_link",
        requestedIp: input.requestedIp,
      },
    });
  });

  return {
    requested: true,
    token,
    admin: toIdentity(admin),
    expiresAt,
  };
}

export async function createAdminSetPasswordToken(
  database: Database,
  adminUserId: string,
  options: TimeOptions & { generateToken?: () => string } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const now = options.now ?? new Date();
  const token = (options.generateToken ?? generateAdminPasswordToken)();
  const expiresAt = new Date(now.getTime() + ADMIN_PASSWORD_SET_TTL_MS);

  await database.transaction(async (tx) => {
    await tx
      .update(adminPasswordTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminPasswordTokens.adminUserId, adminUserId),
          eq(adminPasswordTokens.purpose, "set"),
          isNull(adminPasswordTokens.usedAt),
        ),
      );

    await tx.insert(adminPasswordTokens).values({
      adminUserId,
      purpose: "set",
      tokenHash: hashAdminPasswordToken(token),
      expiresAt,
      createdAt: now,
    });
  });

  return { token, expiresAt };
}

async function findAdminPasswordToken(
  database: Database,
  token: unknown,
  now: Date,
): Promise<{
  token: AdminPasswordToken;
  admin: AdminUser;
} | null> {
  if (typeof token !== "string") {
    return null;
  }

  const candidate = token.trim();

  if (candidate.length < 20 || candidate.length > 512) {
    return null;
  }

  const [row] = await database
    .select({
      token: adminPasswordTokens,
      admin: adminUsers,
    })
    .from(adminPasswordTokens)
    .innerJoin(
      adminUsers,
      eq(adminPasswordTokens.adminUserId, adminUsers.id),
    )
    .where(
      and(
        eq(
          adminPasswordTokens.tokenHash,
          hashAdminPasswordToken(candidate),
        ),
        isNull(adminPasswordTokens.usedAt),
        gt(adminPasswordTokens.expiresAt, now),
        eq(adminUsers.isActive, true),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function validateAdminPasswordToken(
  database: Database,
  token: unknown,
  options: TimeOptions = {},
): Promise<AdminPasswordTokenValidation | null> {
  const now = options.now ?? new Date();
  const row = await findAdminPasswordToken(database, token, now);

  if (!row) {
    return null;
  }

  return {
    tokenId: row.token.id,
    adminId: row.token.adminUserId,
    purpose: row.token.purpose,
    expiresAt: row.token.expiresAt,
  };
}

export async function resetAdminPassword(
  database: Database,
  input: ResetAdminPasswordInput,
  options: TimeOptions = {},
): Promise<ResetAdminPasswordResult> {
  const now = options.now ?? new Date();
  const row = await findAdminPasswordToken(database, input.token, now);

  if (!row) {
    return { ok: false, reason: "invalid_token" };
  }

  const validation = validateAdminPassword(input.password, row.admin.email);

  if (!validation.ok) {
    return {
      ok: false,
      reason: "invalid_password",
      message: validation.message,
    };
  }

  const passwordHash = await hashPassword(input.password as string);

  const updatedAdmin = await database.transaction(async (tx) => {
    const [used] = await tx
      .update(adminPasswordTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminPasswordTokens.id, row.token.id),
          isNull(adminPasswordTokens.usedAt),
          gt(adminPasswordTokens.expiresAt, now),
        ),
      )
      .returning({ id: adminPasswordTokens.id });

    if (!used) {
      return null;
    }

    await tx
      .update(adminPasswordTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminPasswordTokens.adminUserId, row.admin.id),
          isNull(adminPasswordTokens.usedAt),
        ),
      );

    const [admin] = await tx
      .update(adminUsers)
      .set({
        passwordHash,
        passwordSetAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(
        and(
          eq(adminUsers.id, row.admin.id),
          eq(adminUsers.isActive, true),
        ),
      )
      .returning();

    if (!admin) {
      return null;
    }

    await tx
      .delete(adminSessions)
      .where(eq(adminSessions.adminUserId, row.admin.id));

    await tx.insert(auditLog).values({
      adminUserId: admin.id,
      action: "admin.password_reset.completed",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method:
          row.token.purpose === "set" ? "set_link" : "reset_link",
        requestedIp: input.requestedIp ?? null,
      },
    });

    return admin;
  });

  if (!updatedAdmin) {
    return { ok: false, reason: "invalid_token" };
  }

  return { ok: true, admin: toIdentity(updatedAdmin) };
}

export async function findAdminByAdminSession(
  database: Database,
  sessionToken: string,
  options: TimeOptions = {},
): Promise<AdminSessionLookup | null> {
  const now = options.now ?? new Date();
  const tokenHash = hashAdminSessionToken(sessionToken);

  const [row] = await database
    .select({
      session: adminSessions,
      admin: adminUsers,
    })
    .from(adminSessions)
    .innerJoin(
      adminUsers,
      eq(adminSessions.adminUserId, adminUsers.id),
    )
    .where(
      and(
        eq(adminSessions.tokenHash, tokenHash),
        gt(adminSessions.expiresAt, now),
        isNull(adminSessions.revokedAt),
        eq(adminUsers.isActive, true),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  if (
    now.getTime() - row.session.lastUsedAt.getTime() >=
    ADMIN_SESSION_LAST_USED_TOUCH_MS
  ) {
    await database
      .update(adminSessions)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(adminSessions.id, row.session.id),
          lt(
            adminSessions.lastUsedAt,
            new Date(
              now.getTime() - ADMIN_SESSION_LAST_USED_TOUCH_MS,
            ),
          ),
        ),
      );
  }

  return {
    admin: toIdentity(row.admin),
    sessionId: row.session.id,
  };
}

export async function revokeAdminSession(
  database: Database,
  sessionToken: string,
  _options: TimeOptions = {},
): Promise<boolean> {
  const [deleted] = await database
    .delete(adminSessions)
    .where(
      eq(
        adminSessions.tokenHash,
        hashAdminSessionToken(sessionToken),
      ),
    )
    .returning({
      id: adminSessions.id,
      adminUserId: adminSessions.adminUserId,
    });

  if (!deleted) {
    return false;
  }

  await database.insert(auditLog).values({
    adminUserId: deleted.adminUserId,
    action: "admin.logout",
    entity: "admin_session",
    entityId: deleted.id,
    details: { method: "password" },
  });

  return true;
}
