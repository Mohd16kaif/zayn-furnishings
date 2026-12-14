import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { env } from "../config/env";
import { connection, db } from "../db/client";
import {
  adminLoginChallenges,
  adminPasswordTokens,
  adminRecoveryCodes,
  adminSessions,
  adminUsers,
} from "../db/schema";
import {
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  hashAdminPasswordToken,
  normalizeAdminEmail,
} from "../lib/adminAuth";
import { hashPassword, validateAdminPassword } from "../lib/passwordHash";
import {
  base32Decode,
  base32Encode,
  encryptAdminSecret,
} from "../lib/totp";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function isLocalDatabaseUrl(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  try {
    return LOCAL_HOSTS.has(new URL(value).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function findAdmin(email: string) {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const [admin] = await db
    .select()
    .from(adminUsers)
    .where(sql`lower(${adminUsers.email}) = ${email}`)
    .limit(1);

  return admin ?? null;
}

async function setPassword(): Promise<void> {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const email = normalizeAdminEmail(process.env.E2E_ADMIN_EMAIL);

  if (!email) {
    fail("E2E_ADMIN_EMAIL is required.");
  }

  const password = process.env.E2E_ADMIN_PASSWORD ?? "";
  const validation = validateAdminPassword(password, email);

  if (!validation.ok) {
    fail("E2E_ADMIN_PASSWORD does not meet the password rules.");
  }

  const role =
    process.env.E2E_ADMIN_ROLE === "staff" ? "staff" : "owner";
  const now = new Date();
  const passwordHash = await hashPassword(password);

  await db
    .insert(adminUsers)
    .values({
      email,
      role,
      isActive: true,
      passwordHash,
      passwordSetAt: now,
      failedLoginCount: 0,
      lockedUntil: null,
    })
    .onConflictDoUpdate({
      target: adminUsers.email,
      set: {
        role,
        isActive: true,
        passwordHash,
        passwordSetAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });

  console.log(JSON.stringify({ ok: true }));
}

async function createToken(): Promise<void> {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const email = normalizeAdminEmail(process.env.E2E_ADMIN_EMAIL);
  const token = process.env.E2E_ADMIN_TOKEN ?? "";
  const purpose = process.env.E2E_TOKEN_PURPOSE === "set" ? "set" : "reset";

  if (!email) {
    fail("E2E_ADMIN_EMAIL is required.");
  }

  if (token.length < 20) {
    fail("E2E_ADMIN_TOKEN is required.");
  }

  const admin = await findAdmin(email);

  if (!admin) {
    fail("Admin not found.");
  }

  const defaultTtl =
    purpose === "set"
      ? ADMIN_PASSWORD_SET_TTL_MS
      : ADMIN_PASSWORD_RESET_TTL_MS;
  const expiryOverride = process.env.E2E_TOKEN_EXPIRES_IN_MS;
  const ttl =
    expiryOverride === undefined
      ? defaultTtl
      : Number(expiryOverride);

  if (!Number.isFinite(ttl)) {
    fail("E2E_TOKEN_EXPIRES_IN_MS must be a number.");
  }

  const now = new Date();

  await db.insert(adminPasswordTokens).values({
    adminUserId: admin.id,
    purpose,
    tokenHash: hashAdminPasswordToken(token),
    expiresAt: new Date(now.getTime() + ttl),
    createdAt: now,
  });

  console.log(JSON.stringify({ ok: true }));
}

async function enrollTotp(): Promise<void> {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const email = normalizeAdminEmail(process.env.E2E_ADMIN_EMAIL);
  const secret = process.env.E2E_TOTP_SECRET ?? "";

  if (!email) {
    fail("E2E_ADMIN_EMAIL is required.");
  }

  if (!secret) {
    fail("E2E_TOTP_SECRET is required.");
  }

  let decodedSecret: Buffer;

  try {
    decodedSecret = base32Decode(secret);
  } catch {
    fail("E2E_TOTP_SECRET must be valid base32.");
  }

  if (decodedSecret.length !== 20) {
    fail("E2E_TOTP_SECRET must decode to 20 bytes.");
  }

  const admin = await findAdmin(email);

  if (!admin) {
    fail("Admin not found.");
  }

  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(adminUsers)
      .set({
        failedLoginCount: 0,
        lockedUntil: null,
        totpSecretEncrypted: encryptAdminSecret(
          base32Encode(decodedSecret),
          env.ADMIN_AUTH_SECRET,
        ),
        totpEnabledAt: now,
        totpLastStep: null,
      })
      .where(eq(adminUsers.id, admin.id));
    await tx
      .delete(adminLoginChallenges)
      .where(eq(adminLoginChallenges.adminUserId, admin.id));
    await tx
      .delete(adminRecoveryCodes)
      .where(eq(adminRecoveryCodes.adminUserId, admin.id));
  });

  console.log(JSON.stringify({ ok: true }));
}

async function adminState(): Promise<void> {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const email = normalizeAdminEmail(process.env.E2E_ADMIN_EMAIL);

  if (!email) {
    fail("E2E_ADMIN_EMAIL is required.");
  }

  const admin = await findAdmin(email);

  if (!admin) {
    console.log(JSON.stringify({ exists: false }));
    return;
  }

  const [sessionCount] = await db
    .select({ value: count() })
    .from(adminSessions)
    .where(eq(adminSessions.adminUserId, admin.id));
  const [resetTokenCount] = await db
    .select({ value: count() })
    .from(adminPasswordTokens)
    .where(
      and(
        eq(adminPasswordTokens.adminUserId, admin.id),
        eq(adminPasswordTokens.purpose, "reset"),
      ),
    );
  const [unusedResetTokenCount] = await db
    .select({ value: count() })
    .from(adminPasswordTokens)
    .where(
      and(
        eq(adminPasswordTokens.adminUserId, admin.id),
        eq(adminPasswordTokens.purpose, "reset"),
        isNull(adminPasswordTokens.usedAt),
      ),
    );
  const now = Date.now();
  const nowDate = new Date(now);
  const [recoveryCodeCount] = await db
    .select({ value: count() })
    .from(adminRecoveryCodes)
    .where(eq(adminRecoveryCodes.adminUserId, admin.id));
  const [unusedRecoveryCodeCount] = await db
    .select({ value: count() })
    .from(adminRecoveryCodes)
    .where(
      and(
        eq(adminRecoveryCodes.adminUserId, admin.id),
        isNull(adminRecoveryCodes.usedAt),
      ),
    );
  const [challengeCount] = await db
    .select({ value: count() })
    .from(adminLoginChallenges)
    .where(eq(adminLoginChallenges.adminUserId, admin.id));
  const [activeChallengeCount] = await db
    .select({ value: count() })
    .from(adminLoginChallenges)
    .where(
      and(
        eq(adminLoginChallenges.adminUserId, admin.id),
        isNull(adminLoginChallenges.usedAt),
        gt(adminLoginChallenges.expiresAt, nowDate),
      ),
    );

  console.log(
    JSON.stringify({
      exists: true,
      role: admin.role,
      isActive: admin.isActive,
      hasPasswordHash: Boolean(admin.passwordHash),
      passwordSetAt: admin.passwordSetAt?.toISOString() ?? null,
      failedLoginCount: admin.failedLoginCount,
      locked: Boolean(
        admin.lockedUntil && admin.lockedUntil.getTime() > now,
      ),
      sessionCount: Number(sessionCount?.value ?? 0),
      resetTokenCount: Number(resetTokenCount?.value ?? 0),
      unusedResetTokenCount: Number(unusedResetTokenCount?.value ?? 0),
      totpEnabled: Boolean(admin.totpEnabledAt),
      hasTotpSecret: Boolean(admin.totpSecretEncrypted),
      recoveryCodeCount: Number(recoveryCodeCount?.value ?? 0),
      unusedRecoveryCodeCount: Number(
        unusedRecoveryCodeCount?.value ?? 0,
      ),
      challengeCount: Number(challengeCount?.value ?? 0),
      activeChallengeCount: Number(activeChallengeCount?.value ?? 0),
    }),
  );
}

async function tokenState(): Promise<void> {
  if (!db) {
    fail("DATABASE_URL is required.");
  }

  const token = process.env.E2E_ADMIN_TOKEN ?? "";

  if (token.length < 20) {
    fail("E2E_ADMIN_TOKEN is required.");
  }

  const [row] = await db
    .select()
    .from(adminPasswordTokens)
    .where(
      eq(adminPasswordTokens.tokenHash, hashAdminPasswordToken(token)),
    )
    .limit(1);

  if (!row) {
    console.log(
      JSON.stringify({ exists: false, used: false, expired: false }),
    );
    return;
  }

  console.log(
    JSON.stringify({
      exists: true,
      used: Boolean(row.usedAt),
      expired: row.expiresAt.getTime() <= Date.now(),
      purpose: row.purpose,
    }),
  );
}

async function main(): Promise<void> {
  if (env.APP_ENV !== "development") {
    fail("E2E admin helper refuses to run outside development.");
  }

  if (!isLocalDatabaseUrl(env.DATABASE_URL)) {
    fail(
      "E2E admin helper refuses to run: DATABASE_URL must point at localhost or 127.0.0.1.",
    );
  }

  const command = process.argv[2];

  switch (command) {
    case "set-password":
      await setPassword();
      break;
    case "create-token":
      await createToken();
      break;
    case "enroll-totp":
      await enrollTotp();
      break;
    case "admin-state":
      await adminState();
      break;
    case "token-state":
      await tokenState();
      break;
    default:
      fail(
        "Usage: e2eAdminHelper.ts <set-password|create-token|enroll-totp|admin-state|token-state>",
      );
  }
}

main()
  .catch(() => {
    console.error("E2E admin helper failed.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection?.end();
  });
