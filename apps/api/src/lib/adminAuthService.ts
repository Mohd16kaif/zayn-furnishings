import { and, count, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { env } from "../config/env";
import type { Database } from "../db/client";
import {
  adminLoginChallenges,
  adminPasswordTokens,
  adminRecoveryCodes,
  adminSessions,
  adminUsers,
  auditLog,
  type AdminPasswordToken,
  type AdminUser,
} from "../db/schema";
import {
  ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS,
  ADMIN_LOGIN_CHALLENGE_TTL_MS,
  ADMIN_LOGIN_LOCK_MS,
  ADMIN_LOGIN_MAX_FAILED_ATTEMPTS,
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  ADMIN_SESSION_LAST_USED_TOUCH_MS,
  ADMIN_USER_AGENT_MAX_LENGTH,
  adminSessionExpiry,
  generateAdminLoginChallengeToken,
  generateAdminPasswordToken,
  generateAdminSessionToken,
  hashAdminLoginChallengeToken,
  hashAdminPasswordToken,
  hashAdminSessionToken,
  normalizeAdminEmail,
} from "./adminAuth";
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  recoveryCodeHashMatches,
} from "./adminRecoveryCodes";
import {
  base32Decode,
  base32Encode,
  buildTotpAuthUri,
  decryptAdminSecret,
  encryptAdminSecret,
  generateTotpSecret,
  TOTP_ISSUER,
  verifyTotpCode,
} from "./totp";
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

export type AdminLoginChallengePurpose = "verify" | "enroll";

export type LoginAdminResult =
  | {
      ok: true;
      challengeToken: string;
      expiresAt: Date;
      purpose: AdminLoginChallengePurpose;
    }
  | { ok: false };

export type AdminChallengeFailureReason =
  | "invalid_code"
  | "challenge_destroyed"
  | "challenge_invalid";

export type AdminSecondStepResult =
  | {
      ok: true;
      sessionToken: string;
      expiresAt: Date;
      admin: AdminIdentity;
      remainingRecoveryCodes?: number;
    }
  | {
      ok: false;
      reason: AdminChallengeFailureReason;
    };

export type AdminChallengeContext = {
  purpose: AdminLoginChallengePurpose;
  email: string;
  expiresAt: Date;
};

export type AdminTotpEnrollmentSetup = {
  secret: string;
  otpauthUri: string;
  issuer: string;
  account: string;
  expiresAt: Date;
};

export type AdminTotpEnrollmentConfirmResult =
  | { ok: true; recoveryCodes: string[] }
  | { ok: false; reason: AdminChallengeFailureReason };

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

class AdminAuthTransactionAbort extends Error {}

type AdminAuthTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

async function runAbortableTransaction<T>(
  database: Database,
  callback: (tx: AdminAuthTransaction) => Promise<T>,
): Promise<T | null> {
  try {
    return await database.transaction(callback);
  } catch (error) {
    if (error instanceof AdminAuthTransactionAbort) {
      return null;
    }

    throw error;
  }
}

async function recordAdminFailedAttempt(
  database: Database,
  adminId: string,
  now: Date,
): Promise<{ failedLoginCount: number; lockedNow: boolean }> {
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
    .where(eq(adminUsers.id, adminId))
    .returning({
      failedLoginCount: adminUsers.failedLoginCount,
      lockedUntil: adminUsers.lockedUntil,
    });

  return {
    failedLoginCount: updated?.failedLoginCount ?? 0,
    lockedNow: Boolean(updated?.lockedUntil),
  };
}

async function failAdminSecondStep(
  database: Database,
  input: {
    challengeId: string;
    adminId: string;
    now: Date;
    requestedIp: string | null;
    reason: string;
    method: "totp" | "recovery_code";
  },
): Promise<"invalid_code" | "challenge_destroyed"> {
  const nowIso = input.now.toISOString();
  const [updatedChallenge] = await database
    .update(adminLoginChallenges)
    .set({
      attempts: sql`${adminLoginChallenges.attempts} + 1`,
      usedAt: sql`CASE
        WHEN ${adminLoginChallenges.attempts} + 1 >= ${ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS}
        THEN ${nowIso}::timestamptz
        ELSE ${adminLoginChallenges.usedAt}
      END`,
    })
    .where(
      and(
        eq(adminLoginChallenges.id, input.challengeId),
        isNull(adminLoginChallenges.usedAt),
      ),
    )
    .returning({
      attempts: adminLoginChallenges.attempts,
      usedAt: adminLoginChallenges.usedAt,
    });
  const destroyed =
    !updatedChallenge ||
    updatedChallenge.attempts >= ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS ||
    Boolean(updatedChallenge.usedAt);
  const failure = await recordAdminFailedAttempt(
    database,
    input.adminId,
    input.now,
  );

  await recordAuthAudit(database, {
    adminUserId: input.adminId,
    action: "admin.totp.failed",
    entity: "admin_user",
    entityId: input.adminId,
    details: {
      method: input.method,
      requestedIp: input.requestedIp,
      reason: input.reason,
      attempts:
        updatedChallenge?.attempts ?? ADMIN_LOGIN_CHALLENGE_MAX_ATTEMPTS,
      challengeDestroyed: destroyed,
      failedLoginCount: failure.failedLoginCount,
      locked: failure.lockedNow,
    },
  });

  if (failure.lockedNow) {
    await recordAuthAudit(database, {
      adminUserId: input.adminId,
      action: "admin.login.lockout",
      entity: "admin_user",
      entityId: input.adminId,
      details: {
        attempts: ADMIN_LOGIN_MAX_FAILED_ATTEMPTS,
        requestedIp: input.requestedIp,
      },
    });
  }

  return destroyed ? "challenge_destroyed" : "invalid_code";
}

async function findActiveAdminChallenge(
  database: Database,
  token: unknown,
  now: Date,
): Promise<{
  challenge: typeof adminLoginChallenges.$inferSelect;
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
      challenge: adminLoginChallenges,
      admin: adminUsers,
    })
    .from(adminLoginChallenges)
    .innerJoin(
      adminUsers,
      eq(adminLoginChallenges.adminUserId, adminUsers.id),
    )
    .where(
      and(
        eq(
          adminLoginChallenges.tokenHash,
          hashAdminLoginChallengeToken(candidate),
        ),
        isNull(adminLoginChallenges.usedAt),
        gt(adminLoginChallenges.expiresAt, now),
        eq(adminUsers.isActive, true),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function createAdminSessionInTransaction(
  tx: AdminAuthTransaction,
  input: {
    admin: AdminUser;
    now: Date;
    requestedIp: string | null;
    userAgent: string | null;
    method: string;
    extraAudits?: Array<{
      action: string;
      details: Record<string, unknown>;
    }>;
  },
): Promise<{ sessionToken: string; expiresAt: Date }> {
  const sessionToken = generateAdminSessionToken();
  const expiresAt = adminSessionExpiry(input.now);
  const userAgent = truncateUserAgent(input.userAgent);

  await tx
    .update(adminUsers)
    .set({
      failedLoginCount: 0,
      lockedUntil: null,
    })
    .where(eq(adminUsers.id, input.admin.id));

  await tx.insert(adminSessions).values({
    adminUserId: input.admin.id,
    tokenHash: hashAdminSessionToken(sessionToken),
    expiresAt,
    lastUsedAt: input.now,
    createdIp: input.requestedIp,
    userAgent,
    createdAt: input.now,
  });

  for (const audit of input.extraAudits ?? []) {
    await tx.insert(auditLog).values({
      adminUserId: input.admin.id,
      action: audit.action,
      entity: "admin_user",
      entityId: input.admin.id,
      details: audit.details,
    });
  }

  await tx.insert(auditLog).values({
    adminUserId: input.admin.id,
    action: "admin.login",
    entity: "admin_user",
    entityId: input.admin.id,
    details: {
      method: input.method,
      requestedIp: input.requestedIp,
    },
  });

  return { sessionToken, expiresAt };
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
    const purpose: AdminLoginChallengePurpose = admin.totpEnabledAt
      ? "verify"
      : "enroll";
    const challengeToken = generateAdminLoginChallengeToken();
    const expiresAt = new Date(
      now.getTime() + ADMIN_LOGIN_CHALLENGE_TTL_MS,
    );
    const pendingSecretEncrypted =
      purpose === "enroll"
        ? encryptAdminSecret(
            base32Encode(generateTotpSecret()),
            env.ADMIN_AUTH_SECRET,
          )
        : null;

    await database.insert(adminLoginChallenges).values({
      adminUserId: admin.id,
      tokenHash: hashAdminLoginChallengeToken(challengeToken),
      purpose,
      pendingSecretEncrypted,
      attempts: 0,
      expiresAt,
      createdAt: now,
    });

    return {
      ok: true,
      challengeToken,
      expiresAt,
      purpose,
    };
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
    const failure = await recordAdminFailedAttempt(database, admin.id, now);
    failedLoginCount = failure.failedLoginCount;
    lockedNow = failure.lockedNow;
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

    await tx
      .delete(adminLoginChallenges)
      .where(eq(adminLoginChallenges.adminUserId, row.admin.id));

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

export async function getAdminChallengeContext(
  database: Database,
  token: unknown,
  options: TimeOptions = {},
): Promise<AdminChallengeContext | null> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, token, now);

  if (!row) {
    return null;
  }

  if (
    row.challenge.purpose !== "verify" &&
    row.challenge.purpose !== "enroll"
  ) {
    return null;
  }

  return {
    purpose: row.challenge.purpose,
    email: row.admin.email,
    expiresAt: row.challenge.expiresAt,
  };
}

export async function getAdminTotpEnrollmentSetup(
  database: Database,
  token: unknown,
  options: TimeOptions = {},
): Promise<AdminTotpEnrollmentSetup | null> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, token, now);

  if (
    !row ||
    row.challenge.purpose !== "enroll" ||
    row.admin.totpEnabledAt ||
    !row.challenge.pendingSecretEncrypted
  ) {
    return null;
  }

  const secret = decryptAdminSecret(
    row.challenge.pendingSecretEncrypted,
    env.ADMIN_AUTH_SECRET,
  );

  if (!secret) {
    return null;
  }

  try {
    if (base32Decode(secret).length !== 20) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    secret,
    otpauthUri: buildTotpAuthUri({
      secret,
      account: row.admin.email,
    }),
    issuer: TOTP_ISSUER,
    account: row.admin.email,
    expiresAt: row.challenge.expiresAt,
  };
}

export async function verifyAdminTotpLogin(
  database: Database,
  input: {
    token: unknown;
    code: unknown;
    requestedIp: string | null;
    userAgent: string | null;
  },
  options: TimeOptions = {},
): Promise<AdminSecondStepResult> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, input.token, now);

  if (!row) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const { challenge, admin } = row;

  if (
    challenge.purpose !== "verify" ||
    !admin.totpEnabledAt ||
    !admin.totpSecretEncrypted
  ) {
    return { ok: false, reason: "challenge_invalid" };
  }

  if (admin.lockedUntil && admin.lockedUntil.getTime() > now.getTime()) {
    await recordAuthAudit(database, {
      adminUserId: admin.id,
      action: "admin.totp.failed",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method: "totp",
        requestedIp: input.requestedIp,
        reason: "locked",
      },
    });
    return { ok: false, reason: "invalid_code" };
  }

  const secretText = decryptAdminSecret(
    admin.totpSecretEncrypted,
    env.ADMIN_AUTH_SECRET,
  );

  if (!secretText) {
    return { ok: false, reason: "challenge_invalid" };
  }

  let secret: Buffer;

  try {
    secret = base32Decode(secretText);
  } catch {
    return { ok: false, reason: "challenge_invalid" };
  }

  const verified = verifyTotpCode({
    secret,
    code: input.code,
    now,
    lastUsedStep: admin.totpLastStep,
  });

  if (!verified.ok) {
    const reason = await failAdminSecondStep(database, {
      challengeId: challenge.id,
      adminId: admin.id,
      now,
      requestedIp: input.requestedIp,
      reason: verified.reason,
      method: "totp",
    });

    return { ok: false, reason };
  }

  const session = await runAbortableTransaction(database, async (tx) => {
    const [updatedAdmin] = await tx
      .update(adminUsers)
      .set({ totpLastStep: verified.step })
      .where(
        and(
          eq(adminUsers.id, admin.id),
          eq(adminUsers.isActive, true),
          or(
            isNull(adminUsers.totpLastStep),
            lt(adminUsers.totpLastStep, verified.step),
          ),
        ),
      )
      .returning({ id: adminUsers.id });

    if (!updatedAdmin) {
      throw new AdminAuthTransactionAbort();
    }

    const [consumed] = await tx
      .update(adminLoginChallenges)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminLoginChallenges.id, challenge.id),
          isNull(adminLoginChallenges.usedAt),
          gt(adminLoginChallenges.expiresAt, now),
        ),
      )
      .returning({ id: adminLoginChallenges.id });

    if (!consumed) {
      throw new AdminAuthTransactionAbort();
    }

    return createAdminSessionInTransaction(tx, {
      admin,
      now,
      requestedIp: input.requestedIp,
      userAgent: input.userAgent,
      method: "password+totp",
      extraAudits: [
        {
          action: "admin.totp.verified",
          details: {
            method: "totp",
            requestedIp: input.requestedIp,
          },
        },
      ],
    });
  });

  if (!session) {
    const reason = await failAdminSecondStep(database, {
      challengeId: challenge.id,
      adminId: admin.id,
      now,
      requestedIp: input.requestedIp,
      reason: "replayed",
      method: "totp",
    });

    return { ok: false, reason };
  }

  return {
    ok: true,
    ...session,
    admin: toIdentity(admin),
  };
}

export async function useAdminRecoveryCode(
  database: Database,
  input: {
    token: unknown;
    code: unknown;
    requestedIp: string | null;
    userAgent: string | null;
  },
  options: TimeOptions = {},
): Promise<AdminSecondStepResult> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, input.token, now);

  if (!row) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const { challenge, admin } = row;

  if (challenge.purpose !== "verify" || !admin.totpEnabledAt) {
    return { ok: false, reason: "challenge_invalid" };
  }

  if (admin.lockedUntil && admin.lockedUntil.getTime() > now.getTime()) {
    await recordAuthAudit(database, {
      adminUserId: admin.id,
      action: "admin.totp.failed",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method: "recovery_code",
        requestedIp: input.requestedIp,
        reason: "locked",
      },
    });
    return { ok: false, reason: "invalid_code" };
  }

  const recoveryRows = await database
    .select({
      id: adminRecoveryCodes.id,
      codeHash: adminRecoveryCodes.codeHash,
    })
    .from(adminRecoveryCodes)
    .where(
      and(
        eq(adminRecoveryCodes.adminUserId, admin.id),
        isNull(adminRecoveryCodes.usedAt),
      ),
    );
  const matched = recoveryRows.find((recoveryRow) =>
    recoveryCodeHashMatches(
      recoveryRow.codeHash,
      typeof input.code === "string" ? input.code : "",
    ),
  );

  if (!matched) {
    const reason = await failAdminSecondStep(database, {
      challengeId: challenge.id,
      adminId: admin.id,
      now,
      requestedIp: input.requestedIp,
      reason: "recovery_invalid",
      method: "recovery_code",
    });

    return { ok: false, reason };
  }

  const result = await runAbortableTransaction(database, async (tx) => {
    const [used] = await tx
      .update(adminRecoveryCodes)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminRecoveryCodes.id, matched.id),
          isNull(adminRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: adminRecoveryCodes.id });

    if (!used) {
      throw new AdminAuthTransactionAbort();
    }

    const [consumed] = await tx
      .update(adminLoginChallenges)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminLoginChallenges.id, challenge.id),
          isNull(adminLoginChallenges.usedAt),
          gt(adminLoginChallenges.expiresAt, now),
        ),
      )
      .returning({ id: adminLoginChallenges.id });

    if (!consumed) {
      throw new AdminAuthTransactionAbort();
    }

    const session = await createAdminSessionInTransaction(tx, {
      admin,
      now,
      requestedIp: input.requestedIp,
      userAgent: input.userAgent,
      method: "recovery_code",
      extraAudits: [
        {
          action: "admin.recovery_code_used",
          details: {
            method: "recovery_code",
            requestedIp: input.requestedIp,
          },
        },
      ],
    });
    const [remaining] = await tx
      .select({ value: count() })
      .from(adminRecoveryCodes)
      .where(
        and(
          eq(adminRecoveryCodes.adminUserId, admin.id),
          isNull(adminRecoveryCodes.usedAt),
        ),
      );

    return {
      session,
      remainingRecoveryCodes: Number(remaining?.value ?? 0),
    };
  });

  if (!result) {
    const reason = await failAdminSecondStep(database, {
      challengeId: challenge.id,
      adminId: admin.id,
      now,
      requestedIp: input.requestedIp,
      reason: "recovery_race",
      method: "recovery_code",
    });

    return { ok: false, reason };
  }

  return {
    ok: true,
    ...result.session,
    admin: toIdentity(admin),
    remainingRecoveryCodes: result.remainingRecoveryCodes,
  };
}

export async function confirmAdminTotpEnrollment(
  database: Database,
  input: {
    token: unknown;
    code: unknown;
    requestedIp: string | null;
  },
  options: TimeOptions = {},
): Promise<AdminTotpEnrollmentConfirmResult> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, input.token, now);

  if (!row) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const { challenge, admin } = row;

  if (
    challenge.purpose !== "enroll" ||
    admin.totpEnabledAt ||
    !challenge.pendingSecretEncrypted
  ) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const secretText = decryptAdminSecret(
    challenge.pendingSecretEncrypted,
    env.ADMIN_AUTH_SECRET,
  );

  if (!secretText) {
    return { ok: false, reason: "challenge_invalid" };
  }

  let secret: Buffer;

  try {
    secret = base32Decode(secretText);
  } catch {
    return { ok: false, reason: "challenge_invalid" };
  }

  const verified = verifyTotpCode({
    secret,
    code: input.code,
    now,
    lastUsedStep: admin.totpLastStep,
  });

  if (!verified.ok) {
    const reason = await failAdminSecondStep(database, {
      challengeId: challenge.id,
      adminId: admin.id,
      now,
      requestedIp: input.requestedIp,
      reason: verified.reason,
      method: "totp",
    });

    return { ok: false, reason };
  }

  const recoveryCodes = generateRecoveryCodes();
  const encryptedSecret = encryptAdminSecret(
    secretText,
    env.ADMIN_AUTH_SECRET,
  );
  const confirmed = await runAbortableTransaction(database, async (tx) => {
    const [updatedAdmin] = await tx
      .update(adminUsers)
      .set({
        totpSecretEncrypted: encryptedSecret,
        totpEnabledAt: now,
        totpLastStep: verified.step,
      })
      .where(
        and(
          eq(adminUsers.id, admin.id),
          eq(adminUsers.isActive, true),
          isNull(adminUsers.totpEnabledAt),
        ),
      )
      .returning({ id: adminUsers.id });

    if (!updatedAdmin) {
      throw new AdminAuthTransactionAbort();
    }

    const [updatedChallenge] = await tx
      .update(adminLoginChallenges)
      .set({ pendingSecretEncrypted: null })
      .where(
        and(
          eq(adminLoginChallenges.id, challenge.id),
          isNull(adminLoginChallenges.usedAt),
          gt(adminLoginChallenges.expiresAt, now),
        ),
      )
      .returning({ id: adminLoginChallenges.id });

    if (!updatedChallenge) {
      throw new AdminAuthTransactionAbort();
    }

    await tx
      .delete(adminLoginChallenges)
      .where(
        and(
          eq(adminLoginChallenges.adminUserId, admin.id),
          eq(adminLoginChallenges.purpose, "enroll"),
          ne(adminLoginChallenges.id, challenge.id),
        ),
      );

    await tx.insert(adminRecoveryCodes).values(
      recoveryCodes.map((code) => ({
        adminUserId: admin.id,
        codeHash: hashRecoveryCode(code),
        createdAt: now,
      })),
    );

    await tx.insert(auditLog).values({
      adminUserId: admin.id,
      action: "admin.totp.enrolled",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method: "totp",
        requestedIp: input.requestedIp,
        recoveryCodesGenerated: recoveryCodes.length,
      },
    });

    return true;
  });

  if (!confirmed) {
    return { ok: false, reason: "challenge_invalid" };
  }

  return { ok: true, recoveryCodes };
}

export async function completeAdminEnrollmentLogin(
  database: Database,
  input: {
    token: unknown;
    requestedIp: string | null;
    userAgent: string | null;
  },
  options: TimeOptions = {},
): Promise<AdminSecondStepResult> {
  const now = options.now ?? new Date();
  const row = await findActiveAdminChallenge(database, input.token, now);

  if (!row) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const { challenge, admin } = row;

  if (
    challenge.purpose !== "enroll" ||
    challenge.pendingSecretEncrypted !== null ||
    !admin.totpEnabledAt ||
    !admin.totpSecretEncrypted
  ) {
    return { ok: false, reason: "challenge_invalid" };
  }

  const session = await runAbortableTransaction(database, async (tx) => {
    const [consumed] = await tx
      .update(adminLoginChallenges)
      .set({ usedAt: now })
      .where(
        and(
          eq(adminLoginChallenges.id, challenge.id),
          isNull(adminLoginChallenges.usedAt),
          gt(adminLoginChallenges.expiresAt, now),
        ),
      )
      .returning({ id: adminLoginChallenges.id });

    if (!consumed) {
      throw new AdminAuthTransactionAbort();
    }

    return createAdminSessionInTransaction(tx, {
      admin,
      now,
      requestedIp: input.requestedIp,
      userAgent: input.userAgent,
      method: "password+totp",
    });
  });

  if (!session) {
    return { ok: false, reason: "challenge_invalid" };
  }

  return {
    ok: true,
    ...session,
    admin: toIdentity(admin),
  };
}

export async function resetAdminTotp(
  database: Database,
  input: { email: unknown },
  options: TimeOptions = {},
): Promise<{ adminId: string; email: string } | null> {
  const now = options.now ?? new Date();
  const email = normalizeAdminEmail(input.email);

  if (!email) {
    return null;
  }

  const admin = await findAdminByEmail(database, email);

  if (!admin) {
    return null;
  }

  await database.transaction(async (tx) => {
    await tx
      .update(adminUsers)
      .set({
        totpSecretEncrypted: null,
        totpEnabledAt: null,
        totpLastStep: null,
      })
      .where(eq(adminUsers.id, admin.id));
    await tx
      .delete(adminRecoveryCodes)
      .where(eq(adminRecoveryCodes.adminUserId, admin.id));
    await tx
      .delete(adminLoginChallenges)
      .where(eq(adminLoginChallenges.adminUserId, admin.id));
    await tx
      .delete(adminSessions)
      .where(eq(adminSessions.adminUserId, admin.id));
    await tx.insert(auditLog).values({
      adminUserId: admin.id,
      action: "admin.totp.reset",
      entity: "admin_user",
      entityId: admin.id,
      details: {
        method: "server_reset",
        createdAt: now.toISOString(),
      },
    });
  });

  return { adminId: admin.id, email: admin.email };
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
