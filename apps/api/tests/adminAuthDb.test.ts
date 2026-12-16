import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import { env } from "../src/config/env";
import type { Database } from "../src/db/client";
import {
  adminLoginChallenges,
  adminPasswordTokens,
  adminRecoveryCodes,
  adminSessions,
  adminUsers,
  auditLog,
} from "../src/db/schema";
import {
  ADMIN_LOGIN_CHALLENGE_TTL_MS,
  ADMIN_LOGIN_LOCK_MS,
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  adminSessionExpiry,
  hashAdminLoginChallengeToken,
  hashAdminPasswordToken,
  hashAdminSessionToken,
} from "../src/lib/adminAuth";
import {
  completeAdminEnrollmentLogin,
  confirmAdminTotpEnrollment,
  createAdminSetPasswordToken,
  findAdminByAdminSession,
  getAdminChallengeContext,
  getAdminTotpEnrollmentSetup,
  loginAdmin,
  requestAdminPasswordReset,
  resetAdminPassword,
  resetAdminTotp,
  revokeAdminSession,
  useAdminRecoveryCode,
  validateAdminPasswordToken,
  verifyAdminTotpLogin,
} from "../src/lib/adminAuthService";
import {
  base32Decode,
  base32Encode,
  currentTotpStep,
  decryptAdminSecret,
  encryptAdminSecret,
  generateTotpCodeAtStep,
  generateTotpSecret,
} from "../src/lib/totp";
import {
  hashRecoveryCode,
  RECOVERY_CODE_COUNT,
} from "../src/lib/adminRecoveryCodes";
import {
  hashPassword,
  verifyPassword,
} from "../src/lib/passwordHash";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const REQUEST_IP = "203.0.113.50";
const USER_AGENT = "vitest-admin-auth";
const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "another strong password value";

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let sharedPasswordHash = "";
const adminIds: string[] = [];

function uniqueEmail(label: string): string {
  return `admin-auth-test-${label}-${Date.now()}-${randomBytes(
    4,
  ).toString("hex")}@example.com`;
}

function freshToken(): string {
  return randomBytes(32).toString("base64url");
}

function newTotpSecret(): { bytes: Buffer; base32: string } {
  const bytes = generateTotpSecret();

  return { bytes, base32: base32Encode(bytes) };
}

function wrongCode(secretBytes: Buffer, now: Date): string {
  const step = currentTotpStep(now);
  const validCodes = new Set(
    [-1, 0, 1].map((offset) =>
      generateTotpCodeAtStep(secretBytes, step + offset),
    ),
  );

  for (const candidate of ["000000", "111111", "222222", "999999"]) {
    if (!validCodes.has(candidate)) {
      return candidate;
    }
  }

  return "123123";
}

async function createAdmin(
  role: "owner" | "staff",
  options: {
    isActive?: boolean;
    password?: string | null;
    totpSecret?: string | null;
  } = {},
) {
  const email = uniqueEmail(role);
  const isActive = options.isActive ?? true;
  const password =
    options.password === undefined ? PASSWORD : options.password;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email,
      role,
      isActive,
      passwordHash: password ? sharedPasswordHash : null,
      passwordSetAt: password ? new Date() : null,
      ...(options.totpSecret
        ? {
            totpSecretEncrypted: encryptAdminSecret(
              options.totpSecret,
              env.ADMIN_AUTH_SECRET,
            ),
            totpEnabledAt: new Date("2026-01-01T00:00:00.000Z"),
            totpLastStep: null,
          }
        : {}),
    })
    .returning();

  adminIds.push(admin.id);

  return admin;
}

function login(
  email: string,
  password: string,
  now: Date,
) {
  return loginAdmin(
    database,
    {
      email,
      password,
      requestedIp: REQUEST_IP,
      userAgent: USER_AGENT,
    },
    { now },
  );
}

async function freshAdmin(adminId: string) {
  const [row] = await database
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, adminId))
    .limit(1);

  return row;
}

function nextCodeForAdmin(
  admin: { totpLastStep: number | null },
  secretBytes: Buffer,
  now: Date,
): { code: string; step: number } {
  const currentStep = currentTotpStep(now);
  const step =
    admin.totpLastStep !== null && admin.totpLastStep >= currentStep
      ? admin.totpLastStep + 1
      : currentStep;

  if (step > currentStep + 1) {
    throw new Error("Test time must advance past the previous TOTP step.");
  }

  return { code: generateTotpCodeAtStep(secretBytes, step), step };
}

async function loginSession(
  adminId: string,
  email: string,
  password: string,
  now: Date,
  secretBytes: Buffer,
) {
  const challenge = await login(email, password, now);

  if (!challenge.ok || challenge.purpose !== "verify") {
    throw new Error("Expected a verify challenge.");
  }

  const admin = await freshAdmin(adminId);
  const { code } = nextCodeForAdmin(admin, secretBytes, now);

  return verifyAdminTotpLogin(
    database,
    {
      token: challenge.challengeToken,
      code,
      requestedIp: REQUEST_IP,
      userAgent: USER_AGENT,
    },
    { now },
  );
}

async function enrollAdmin(
  adminId: string,
  email: string,
  now: Date,
) {
  const challenge = await login(email, PASSWORD, now);

  if (!challenge.ok || challenge.purpose !== "enroll") {
    throw new Error("Expected an enroll challenge.");
  }

  const setup = await getAdminTotpEnrollmentSetup(
    database,
    challenge.challengeToken,
    { now },
  );

  if (!setup) {
    throw new Error("Enrollment setup failed.");
  }

  const secret = {
    bytes: base32Decode(setup.secret),
    base32: setup.secret,
  };
  const code = generateTotpCodeAtStep(
    secret.bytes,
    currentTotpStep(now),
  );
  const confirmed = await confirmAdminTotpEnrollment(
    database,
    {
      token: challenge.challengeToken,
      code,
      requestedIp: REQUEST_IP,
    },
    { now },
  );

  if (!confirmed.ok) {
    throw new Error("Enrollment confirmation failed.");
  }

  const completed = await completeAdminEnrollmentLogin(
    database,
    {
      token: challenge.challengeToken,
      requestedIp: REQUEST_IP,
      userAgent: USER_AGENT,
    },
    { now },
  );

  if (!completed.ok) {
    throw new Error("Enrollment completion failed.");
  }

  const admin = await freshAdmin(adminId);

  return {
    secret,
    recoveryCodes: confirmed.recoveryCodes,
    challengeToken: challenge.challengeToken,
    session: completed,
    admin,
  };
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  client = postgres(TEST_DATABASE_URL, {
    max: 10,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
  sharedPasswordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (adminIds.length > 0) {
    await database
      .delete(auditLog)
      .where(inArray(auditLog.adminUserId, adminIds));
    await database
      .delete(adminUsers)
      .where(inArray(adminUsers.id, adminIds));
  }

  await client.end();
});

describeWithDatabase("admin password and TOTP auth database behavior", () => {
  it(
    "requires enrollment on first login, stores only encrypted secrets and hashed recovery codes, and creates sessions only after the second step",
    async () => {
      const admin = await createAdmin("owner");
      const now = new Date("2026-02-01T12:00:00.000Z");
      const first = await login(admin.email, PASSWORD, now);

      expect(first.ok).toBe(true);

      if (!first.ok) {
        throw new Error("Login failed.");
      }

      expect(first.purpose).toBe("enroll");
      expect(first.challengeToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(first.expiresAt.getTime()).toBe(
        now.getTime() + ADMIN_LOGIN_CHALLENGE_TTL_MS,
      );
      expect("sessionToken" in first).toBe(false);

      const sessionsBefore = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));
      expect(sessionsBefore).toHaveLength(0);

      const [challengeRow] = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, admin.id))
        .limit(1);

      expect(challengeRow.purpose).toBe("enroll");
      expect(challengeRow.attempts).toBe(0);
      expect(challengeRow.usedAt).toBeNull();
      expect(challengeRow.tokenHash).not.toBe(first.challengeToken);
      expect(challengeRow.tokenHash).toBe(
        hashAdminLoginChallengeToken(first.challengeToken),
      );
      expect(challengeRow.pendingSecretEncrypted).toMatch(
        /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
      );

      const context = await getAdminChallengeContext(
        database,
        first.challengeToken,
        { now },
      );

      expect(context).toMatchObject({
        purpose: "enroll",
        email: admin.email,
      });

      const setup = await getAdminTotpEnrollmentSetup(
        database,
        first.challengeToken,
        { now },
      );

      expect(setup).not.toBeNull();

      if (!setup) {
        throw new Error("Setup failed.");
      }

      const secretBytes = base32Decode(setup.secret);
      expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(setup.otpauthUri).toContain("otpauth://totp/");
      expect(setup.otpauthUri).toContain(
        encodeURIComponent("K&M Furniture Gallery"),
      );
      expect(setup.otpauthUri).toContain(
        encodeURIComponent(admin.email),
      );
      expect(
        decryptAdminSecret(
          challengeRow.pendingSecretEncrypted!,
          env.ADMIN_AUTH_SECRET,
        ),
      ).toBe(setup.secret);

      const step = currentTotpStep(now);
      const code = generateTotpCodeAtStep(secretBytes, step);
      const confirmed = await confirmAdminTotpEnrollment(
        database,
        {
          token: first.challengeToken,
          code,
          requestedIp: REQUEST_IP,
        },
        { now },
      );

      expect(confirmed.ok).toBe(true);

      if (!confirmed.ok) {
        throw new Error("Enrollment confirm failed.");
      }

      expect(confirmed.recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
      expect(new Set(confirmed.recoveryCodes).size).toBe(
        RECOVERY_CODE_COUNT,
      );

      for (const recoveryCode of confirmed.recoveryCodes) {
        expect(recoveryCode).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
      }

      const adminAfterConfirm = await freshAdmin(admin.id);
      expect(adminAfterConfirm.totpEnabledAt?.getTime()).toBe(
        now.getTime(),
      );
      expect(adminAfterConfirm.totpLastStep).toBe(step);
      expect(adminAfterConfirm.totpSecretEncrypted).toMatch(/^v1\./);
      expect(adminAfterConfirm.totpSecretEncrypted).not.toContain(
        setup.secret,
      );
      expect(
        decryptAdminSecret(
          adminAfterConfirm.totpSecretEncrypted!,
          env.ADMIN_AUTH_SECRET,
        ),
      ).toBe(setup.secret);

      const sessionsAfterConfirm = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));
      expect(sessionsAfterConfirm).toHaveLength(0);

      const [challengeAfterConfirm] = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.id, challengeRow.id))
        .limit(1);
      expect(challengeAfterConfirm.pendingSecretEncrypted).toBeNull();
      expect(challengeAfterConfirm.usedAt).toBeNull();

      const recoveryRows = await database
        .select()
        .from(adminRecoveryCodes)
        .where(eq(adminRecoveryCodes.adminUserId, admin.id));
      expect(recoveryRows).toHaveLength(RECOVERY_CODE_COUNT);
      const storedHashes = recoveryRows.map((row) => row.codeHash).sort();
      expect(storedHashes).toEqual(
        confirmed.recoveryCodes.map(hashRecoveryCode).sort(),
      );
      expect(storedHashes.join("\n")).not.toContain(
        confirmed.recoveryCodes[0],
      );

      const completed = await completeAdminEnrollmentLogin(
        database,
        {
          token: first.challengeToken,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(completed.ok).toBe(true);

      if (!completed.ok) {
        throw new Error("Enrollment completion failed.");
      }

      expect(completed.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(completed.expiresAt.getTime()).toBe(
        adminSessionExpiry(now).getTime(),
      );
      expect(completed.admin.role).toBe("owner");

      const [usedChallenge] = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.id, challengeRow.id))
        .limit(1);
      expect(usedChallenge.usedAt?.getTime()).toBe(now.getTime());

      const [session] = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id))
        .orderBy(desc(adminSessions.createdAt))
        .limit(1);

      expect(session.tokenHash).not.toBe(completed.sessionToken);
      expect(session.tokenHash).toBe(
        hashAdminSessionToken(completed.sessionToken),
      );
      expect(session.expiresAt.getTime()).toBe(
        now.getTime() + 7 * 24 * 60 * 60 * 1000,
      );
      expect(session.lastUsedAt.getTime()).toBe(now.getTime());

      const adminAfterComplete = await freshAdmin(admin.id);
      expect(adminAfterComplete.failedLoginCount).toBe(0);
      expect(adminAfterComplete.lockedUntil).toBeNull();

      const audits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
          ),
        );
      const actions = audits.map((row) => row.action);
      expect(actions).toContain("admin.totp.enrolled");
      expect(actions).toContain("admin.login");
      expect(actions).not.toContain("admin.totp.verified");

      const updateAudit = audits.find(
        (row) => row.action === "admin.totp.enrolled",
      );
      expect(updateAudit?.details).not.toMatchObject({
        secret: expect.anything(),
      });

      const serialized = JSON.stringify(audits.map((row) => row.details));
      expect(serialized).not.toContain(setup.secret);
      expect(serialized).not.toContain(confirmed.recoveryCodes[0]);
      expect(serialized).not.toContain(completed.sessionToken);
      expect(serialized).not.toContain(PASSWORD);
    },
    90_000,
  );

  it(
    "keeps an unconfirmed enrollment challenge bound to its own confirmation",
    async () => {
      const admin = await createAdmin("staff");
      const now = new Date("2026-02-01T13:00:00.000Z");
      const unconfirmed = await login(admin.email, PASSWORD, now);
      const secondNow = new Date(now.getTime() + 1000);
      const enrolling = await login(admin.email, PASSWORD, secondNow);

      if (
        !unconfirmed.ok ||
        unconfirmed.purpose !== "enroll" ||
        !enrolling.ok ||
        enrolling.purpose !== "enroll"
      ) {
        throw new Error("Expected two enroll challenges.");
      }

      expect(unconfirmed.challengeToken).not.toBe(enrolling.challengeToken);

      const beforeConfirm = await completeAdminEnrollmentLogin(
        database,
        {
          token: unconfirmed.challengeToken,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: secondNow },
      );
      expect(beforeConfirm).toEqual({
        ok: false,
        reason: "challenge_invalid",
      });

      const setup = await getAdminTotpEnrollmentSetup(
        database,
        enrolling.challengeToken,
        { now: secondNow },
      );

      if (!setup) {
        throw new Error("Enrollment setup failed.");
      }

      const confirmed = await confirmAdminTotpEnrollment(
        database,
        {
          token: enrolling.challengeToken,
          code: generateTotpCodeAtStep(
            base32Decode(setup.secret),
            currentTotpStep(secondNow),
          ),
          requestedIp: REQUEST_IP,
        },
        { now: secondNow },
      );
      expect(confirmed.ok).toBe(true);

      const exploit = await completeAdminEnrollmentLogin(
        database,
        {
          token: unconfirmed.challengeToken,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: secondNow },
      );
      expect(exploit).toEqual({ ok: false, reason: "challenge_invalid" });

      const remaining = await database
        .select({
          pendingSecretEncrypted:
            adminLoginChallenges.pendingSecretEncrypted,
          usedAt: adminLoginChallenges.usedAt,
        })
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, admin.id));
      expect(remaining).toEqual([
        { pendingSecretEncrypted: null, usedAt: null },
      ]);

      const completed = await completeAdminEnrollmentLogin(
        database,
        {
          token: enrolling.challengeToken,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: secondNow },
      );
      expect(completed.ok).toBe(true);
    },
    60_000,
  );

  it(
    "returns the same generic failure for unknown, inactive, no-password and wrong-password cases with comparable work",
    async () => {
      const active = await createAdmin("staff");
      const inactive = await createAdmin("staff", { isActive: false });
      const noPassword = await createAdmin("staff", { password: null });
      const unknownEmail = uniqueEmail("unknown");
      const now = new Date("2026-02-02T12:00:00.000Z");
      const [adminsBefore] = await database
        .select({ value: count() })
        .from(adminUsers);

      const startedUnknown = performance.now();
      const unknown = await login(unknownEmail, PASSWORD, now);
      const unknownMs = performance.now() - startedUnknown;

      const startedWrong = performance.now();
      const wrong = await login(
        active.email,
        "wrong password value",
        now,
      );
      const wrongMs = performance.now() - startedWrong;

      const inactiveResult = await login(
        inactive.email,
        PASSWORD,
        new Date(now.getTime() + 1000),
      );
      const noPasswordResult = await login(
        noPassword.email,
        PASSWORD,
        new Date(now.getTime() + 2000),
      );

      for (const result of [
        unknown,
        wrong,
        inactiveResult,
        noPasswordResult,
      ]) {
        expect(result).toEqual({ ok: false });
      }

      expect(JSON.stringify(unknown)).toBe(JSON.stringify(wrong));
      expect(unknownMs).toBeGreaterThan(10);
      expect(wrongMs).toBeGreaterThan(10);
      expect(
        Math.max(unknownMs, wrongMs) / Math.min(unknownMs, wrongMs),
      ).toBeLessThan(8);

      const [adminsAfter] = await database
        .select({ value: count() })
        .from(adminUsers);

      expect(Number(adminsAfter?.value ?? 0)).toBe(
        Number(adminsBefore?.value ?? 0),
      );

      const activeChallenges = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, active.id));
      expect(activeChallenges).toHaveLength(0);
    },
    60_000,
  );

  it(
    "locks an account after five failed logins for 15 minutes and unlocks after the window",
    async () => {
      const secret = newTotpSecret();
      const admin = await createAdmin("staff", {
        totpSecret: secret.base32,
      });
      const now = new Date("2026-02-03T12:00:00.000Z");

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const result = await login(
          admin.email,
          "wrong password value",
          now,
        );

        expect(result).toEqual({ ok: false });
      }

      const [locked] = await database
        .select()
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      expect(locked.failedLoginCount).toBe(5);
      expect(locked.lockedUntil?.getTime()).toBe(
        now.getTime() + ADMIN_LOGIN_LOCK_MS,
      );

      const lockedCorrect = await login(
        admin.email,
        PASSWORD,
        new Date(now.getTime() + ADMIN_LOGIN_LOCK_MS - 60_000),
      );

      expect(lockedCorrect).toEqual({ ok: false });

      const [stillLocked] = await database
        .select()
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      expect(stillLocked.lockedUntil?.getTime()).toBe(
        now.getTime() + ADMIN_LOGIN_LOCK_MS,
      );
      expect(stillLocked.failedLoginCount).toBe(5);

      const unlockNow = new Date(
        now.getTime() + ADMIN_LOGIN_LOCK_MS + 1000,
      );
      const unlocked = await login(admin.email, PASSWORD, unlockNow);

      expect(unlocked.ok).toBe(true);

      if (!unlocked.ok || unlocked.purpose !== "verify") {
        throw new Error("Unlocked login did not start verification.");
      }

      const afterUnlockBeforeSecondStep = await freshAdmin(admin.id);
      expect(afterUnlockBeforeSecondStep.failedLoginCount).toBe(5);

      const { code } = nextCodeForAdmin(
        afterUnlockBeforeSecondStep,
        secret.bytes,
        unlockNow,
      );
      const verified = await verifyAdminTotpLogin(
        database,
        {
          token: unlocked.challengeToken,
          code,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: unlockNow },
      );

      expect(verified.ok).toBe(true);

      const [afterUnlock] = await database
        .select()
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      expect(afterUnlock.failedLoginCount).toBe(0);
      expect(afterUnlock.lockedUntil).toBeNull();

      const audits = await database
        .select()
        .from(auditLog)
        .where(eq(auditLog.adminUserId, admin.id));

      expect(
        audits.some((row) => row.action === "admin.login.failed"),
      ).toBe(true);
      expect(
        audits.some((row) => row.action === "admin.login.lockout"),
      ).toBe(true);
      expect(
        audits.some((row) => row.action === "admin.totp.verified"),
      ).toBe(true);
    },
    60_000,
  );

  it(
    "creates hashed password tokens, expires and invalidates them, and resets once while killing sessions but keeping the authenticator",
    async () => {
      const secret = newTotpSecret();
      const admin = await createAdmin("staff", {
        totpSecret: secret.base32,
      });
      const now = new Date("2026-02-04T12:00:00.000Z");
      const firstToken = freshToken();

      const firstRequest = await requestAdminPasswordReset(
        database,
        { email: admin.email, requestedIp: REQUEST_IP },
        { now, generateToken: () => firstToken },
      );

      expect(firstRequest.requested).toBe(true);

      if (!firstRequest.requested) {
        throw new Error("Password reset request failed.");
      }

      expect(firstRequest.token).toBe(firstToken);
      expect(firstRequest.expiresAt.getTime()).toBe(
        now.getTime() + ADMIN_PASSWORD_RESET_TTL_MS,
      );

      const [firstRow] = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.adminUserId, admin.id))
        .orderBy(asc(adminPasswordTokens.createdAt))
        .limit(1);

      expect(firstRow.purpose).toBe("reset");
      expect(firstRow.tokenHash).not.toBe(firstToken);
      expect(firstRow.tokenHash).toBe(hashAdminPasswordToken(firstToken));
      expect(firstRow.expiresAt.getTime()).toBe(
        now.getTime() + ADMIN_PASSWORD_RESET_TTL_MS,
      );
      expect(firstRow.usedAt).toBeNull();

      const unknownResult = await requestAdminPasswordReset(
        database,
        { email: uniqueEmail("reset-unknown"), requestedIp: REQUEST_IP },
        { now, generateToken: freshToken },
      );
      const inactive = await createAdmin("staff", { isActive: false });
      const inactiveResult = await requestAdminPasswordReset(
        database,
        { email: inactive.email, requestedIp: REQUEST_IP },
        { now, generateToken: freshToken },
      );

      expect(unknownResult.requested).toBe(false);
      expect(inactiveResult.requested).toBe(false);
      const inactiveTokens = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.adminUserId, inactive.id));
      expect(inactiveTokens).toHaveLength(0);

      const secondNow = new Date(now.getTime() + 60_000);
      const secondToken = freshToken();
      const secondRequest = await requestAdminPasswordReset(
        database,
        { email: admin.email, requestedIp: REQUEST_IP },
        { now: secondNow, generateToken: () => secondToken },
      );

      expect(secondRequest.requested).toBe(true);

      const rows = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.adminUserId, admin.id))
        .orderBy(asc(adminPasswordTokens.createdAt));

      expect(rows).toHaveLength(2);
      expect(rows[0].usedAt?.getTime()).toBe(secondNow.getTime());
      expect(rows[1].usedAt).toBeNull();
      expect(rows[1].tokenHash).toBe(hashAdminPasswordToken(secondToken));

      expect(
        await validateAdminPasswordToken(database, firstToken, {
          now: secondNow,
        }),
      ).toBeNull();

      const valid = await validateAdminPasswordToken(
        database,
        secondToken,
        { now: secondNow },
      );

      expect(valid).toMatchObject({
        adminId: admin.id,
        purpose: "reset",
        expiresAt: rows[1].expiresAt,
      });
      expect(
        await validateAdminPasswordToken(database, secondToken, {
          now: new Date(rows[1].expiresAt.getTime() + 1),
        }),
      ).toBeNull();

      const badPassword = await resetAdminPassword(
        database,
        {
          token: secondToken,
          password: "too short",
          requestedIp: REQUEST_IP,
        },
        { now: secondNow },
      );

      expect(badPassword).toEqual({
        ok: false,
        reason: "invalid_password",
        message: "Password must be 12 to 128 characters.",
      });

      const [stillUnused] = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.id, rows[1].id))
        .limit(1);

      expect(stillUnused.usedAt).toBeNull();

      const firstSession = await loginSession(
        admin.id,
        admin.email,
        PASSWORD,
        secondNow,
        secret.bytes,
      );
      const secondSession = await loginSession(
        admin.id,
        admin.email,
        PASSWORD,
        new Date(secondNow.getTime() + 60_000),
        secret.bytes,
      );

      expect(firstSession.ok).toBe(true);
      expect(secondSession.ok).toBe(true);

      if (!firstSession.ok || !secondSession.ok) {
        throw new Error("Session setup for reset failed.");
      }

      await database
        .update(adminUsers)
        .set({
          failedLoginCount: 5,
          lockedUntil: new Date(secondNow.getTime() + 15 * 60_000),
        })
        .where(eq(adminUsers.id, admin.id));

      const [sessionsBefore] = await database
        .select({ value: count() })
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));

      expect(Number(sessionsBefore?.value ?? 0)).toBe(2);

      const adminBeforeReset = await freshAdmin(admin.id);
      const resetNow = new Date(secondNow.getTime() + 120_000);
      const reset = await resetAdminPassword(
        database,
        {
          token: secondToken,
          password: NEW_PASSWORD,
          requestedIp: REQUEST_IP,
        },
        { now: resetNow },
      );

      expect(reset.ok).toBe(true);

      const [updatedAdmin] = await database
        .select()
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      expect(updatedAdmin.passwordHash).not.toBe(sharedPasswordHash);
      expect(
        await verifyPassword(NEW_PASSWORD, updatedAdmin.passwordHash!),
      ).toBe(true);
      expect(
        await verifyPassword(PASSWORD, updatedAdmin.passwordHash!),
      ).toBe(false);
      expect(updatedAdmin.passwordSetAt?.getTime()).toBe(
        resetNow.getTime(),
      );
      expect(updatedAdmin.failedLoginCount).toBe(0);
      expect(updatedAdmin.lockedUntil).toBeNull();
      expect(updatedAdmin.totpEnabledAt?.getTime()).toBe(
        adminBeforeReset.totpEnabledAt?.getTime(),
      );
      expect(updatedAdmin.totpSecretEncrypted).toBe(
        adminBeforeReset.totpSecretEncrypted,
      );
      expect(updatedAdmin.totpLastStep).toBe(
        adminBeforeReset.totpLastStep,
      );

      const [usedRow] = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.id, rows[1].id))
        .limit(1);

      expect(usedRow.usedAt?.getTime()).toBe(resetNow.getTime());

      const [sessionsAfter] = await database
        .select({ value: count() })
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));

      expect(Number(sessionsAfter?.value ?? 0)).toBe(0);
      expect(
        await findAdminByAdminSession(
          database,
          firstSession.sessionToken,
          { now: resetNow },
        ),
      ).toBeNull();
      expect(
        await findAdminByAdminSession(
          database,
          secondSession.sessionToken,
          { now: resetNow },
        ),
      ).toBeNull();

      const reused = await resetAdminPassword(
        database,
        {
          token: secondToken,
          password: "yet another strong password",
          requestedIp: REQUEST_IP,
        },
        { now: new Date(resetNow.getTime() + 1000) },
      );

      expect(reused).toEqual({ ok: false, reason: "invalid_token" });

      const loginNow = new Date(resetNow.getTime() + 60_000);
      const loginAfterReset = await login(
        admin.email,
        NEW_PASSWORD,
        loginNow,
      );

      expect(loginAfterReset.ok).toBe(true);

      if (!loginAfterReset.ok) {
        throw new Error("Login after reset failed.");
      }

      expect(loginAfterReset.purpose).toBe("verify");
      expect("sessionToken" in loginAfterReset).toBe(false);

      const refreshedAdmin = await freshAdmin(admin.id);
      const { code: codeAfterReset } = nextCodeForAdmin(
        refreshedAdmin,
        secret.bytes,
        loginNow,
      );
      const verifiedAfterReset = await verifyAdminTotpLogin(
        database,
        {
          token: loginAfterReset.challengeToken,
          code: codeAfterReset,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: loginNow },
      );

      expect(verifiedAfterReset.ok).toBe(true);

      const setNow = new Date(loginNow.getTime() + 3000);
      const setToken = freshToken();
      const createdSet = await createAdminSetPasswordToken(
        database,
        admin.id,
        { now: setNow, generateToken: () => setToken },
      );

      expect(createdSet.expiresAt.getTime()).toBe(
        setNow.getTime() + ADMIN_PASSWORD_SET_TTL_MS,
      );

      const [setRow] = await database
        .select()
        .from(adminPasswordTokens)
        .where(
          eq(
            adminPasswordTokens.tokenHash,
            hashAdminPasswordToken(setToken),
          ),
        )
        .limit(1);

      expect(setRow.purpose).toBe("set");
      expect(setRow.usedAt).toBeNull();
      expect(
        await validateAdminPasswordToken(database, setToken, {
          now: setNow,
        }),
      ).not.toBeNull();

      const audits = await database
        .select()
        .from(auditLog)
        .where(eq(auditLog.adminUserId, admin.id));
      const actions = audits.map((row) => row.action);

      expect(actions).toContain("admin.password_reset.requested");
      expect(actions).toContain("admin.password_reset.completed");
      expect(actions).toContain("admin.totp.verified");

      const serialized = JSON.stringify(audits.map((row) => row.details));
      expect(serialized).not.toContain(firstToken);
      expect(serialized).not.toContain(secondToken);
      expect(serialized).not.toContain(setToken);
      expect(serialized).not.toContain(NEW_PASSWORD);
      expect(serialized).not.toContain(secret.base32);
    },
    120_000,
  );

  it(
    "expires and touches sessions, rejects deactivated admins, and deletes sessions on logout",
    async () => {
      const secret = newTotpSecret();
      const admin = await createAdmin("staff", {
        totpSecret: secret.base32,
      });
      const now = new Date("2026-02-05T12:00:00.000Z");
      const loggedIn = await loginSession(
        admin.id,
        admin.email,
        PASSWORD,
        now,
        secret.bytes,
      );

      expect(loggedIn.ok).toBe(true);

      if (!loggedIn.ok) {
        throw new Error("Login failed.");
      }

      const [session] = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id))
        .orderBy(desc(adminSessions.createdAt))
        .limit(1);

      expect(
        (
          await findAdminByAdminSession(database, loggedIn.sessionToken, {
            now: new Date(now.getTime() + 60_000),
          })
        )?.admin.role,
      ).toBe("staff");

      const [beforeTouch] = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.id, session.id))
        .limit(1);

      expect(beforeTouch.lastUsedAt.getTime()).toBe(now.getTime());

      expect(
        await findAdminByAdminSession(database, loggedIn.sessionToken, {
          now: new Date(now.getTime() + 6 * 60_000),
        }),
      ).not.toBeNull();

      const [afterTouch] = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.id, session.id))
        .limit(1);

      expect(afterTouch.lastUsedAt.getTime()).toBe(
        now.getTime() + 6 * 60_000,
      );

      expect(
        await findAdminByAdminSession(database, loggedIn.sessionToken, {
          now: new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000),
        }),
      ).toBeNull();

      const secondNow = new Date(now.getTime() + 120_000);
      const second = await loginSession(
        admin.id,
        admin.email,
        PASSWORD,
        secondNow,
        secret.bytes,
      );

      expect(second.ok).toBe(true);

      if (!second.ok) {
        throw new Error("Second login failed.");
      }

      const revoked = await revokeAdminSession(
        database,
        second.sessionToken,
        { now: new Date(secondNow.getTime() + 60_000) },
      );

      expect(revoked).toBe(true);

      const remaining = await database
        .select()
        .from(adminSessions)
        .where(
          and(
            eq(adminSessions.adminUserId, admin.id),
            eq(
              adminSessions.tokenHash,
              hashAdminSessionToken(second.sessionToken),
            ),
          ),
        );

      expect(remaining).toHaveLength(0);
      expect(
        await findAdminByAdminSession(database, second.sessionToken, {
          now: new Date(secondNow.getTime() + 60_000),
        }),
      ).toBeNull();

      const logoutAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.logout"),
          ),
        );

      expect(logoutAudits.length).toBeGreaterThanOrEqual(1);

      await database
        .update(adminUsers)
        .set({ isActive: false })
        .where(eq(adminUsers.id, admin.id));

      expect(
        await findAdminByAdminSession(database, loggedIn.sessionToken, {
          now: new Date(now.getTime() + 60_000),
        }),
      ).toBeNull();
    },
    60_000,
  );

  it(
    "rejects replayed codes and invalid formats, and counts failures toward challenge destruction and lockout",
    async () => {
      const replaySecret = newTotpSecret();
      const replayAdmin = await createAdmin("staff", {
        totpSecret: replaySecret.base32,
      });
      const now = new Date("2026-02-06T12:00:00.000Z");
      const currentStep = currentTotpStep(now);
      const firstCode = generateTotpCodeAtStep(
        replaySecret.bytes,
        currentStep,
      );

      const firstChallenge = await login(replayAdmin.email, PASSWORD, now);

      if (!firstChallenge.ok || firstChallenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      const firstVerify = await verifyAdminTotpLogin(
        database,
        {
          token: firstChallenge.challengeToken,
          code: firstCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(firstVerify.ok).toBe(true);

      const replayChallenge = await login(
        replayAdmin.email,
        PASSWORD,
        now,
      );

      if (!replayChallenge.ok || replayChallenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      const replayed = await verifyAdminTotpLogin(
        database,
        {
          token: replayChallenge.challengeToken,
          code: firstCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(replayed).toEqual({ ok: false, reason: "invalid_code" });

      const invalidLength = await verifyAdminTotpLogin(
        database,
        {
          token: replayChallenge.challengeToken,
          code: "12345",
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(invalidLength).toEqual({
        ok: false,
        reason: "invalid_code",
      });

      const invalidFormat = await verifyAdminTotpLogin(
        database,
        {
          token: replayChallenge.challengeToken,
          code: "12345a",
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(invalidFormat).toEqual({
        ok: false,
        reason: "invalid_code",
      });

      const nextCode = generateTotpCodeAtStep(
        replaySecret.bytes,
        currentStep + 1,
      );
      const acceptedAfterFailures = await verifyAdminTotpLogin(
        database,
        {
          token: replayChallenge.challengeToken,
          code: nextCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );

      expect(acceptedAfterFailures.ok).toBe(true);

      const replayAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, replayAdmin.id),
            eq(auditLog.action, "admin.totp.failed"),
          ),
        );
      expect(replayAudits).toHaveLength(3);
      expect(
        replayAudits.map((row) => row.details),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ reason: "replayed" }),
          expect.objectContaining({ reason: "invalid_format" }),
        ]),
      );

      const lockSecret = newTotpSecret();
      const lockAdmin = await createAdmin("staff", {
        totpSecret: lockSecret.base32,
      });
      const lockNow = new Date("2026-02-07T12:00:00.000Z");
      const lockChallenge = await login(lockAdmin.email, PASSWORD, lockNow);

      if (!lockChallenge.ok || lockChallenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      let finalFailure: Awaited<
        ReturnType<typeof verifyAdminTotpLogin>
      > | null = null;

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        finalFailure = await verifyAdminTotpLogin(
          database,
          {
            token: lockChallenge.challengeToken,
            code: wrongCode(lockSecret.bytes, lockNow),
            requestedIp: REQUEST_IP,
            userAgent: USER_AGENT,
          },
          { now: lockNow },
        );

        expect(finalFailure).toEqual({
          ok: false,
          reason:
            attempt === 5 ? "challenge_destroyed" : "invalid_code",
        });
      }

      const [destroyedChallenge] = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, lockAdmin.id))
        .limit(1);
      expect(destroyedChallenge.attempts).toBe(5);
      expect(destroyedChallenge.usedAt?.getTime()).toBe(lockNow.getTime());

      const lockedAdmin = await freshAdmin(lockAdmin.id);
      expect(lockedAdmin.failedLoginCount).toBe(5);
      expect(lockedAdmin.lockedUntil?.getTime()).toBe(
        lockNow.getTime() + ADMIN_LOGIN_LOCK_MS,
      );

      const afterDestroy = await verifyAdminTotpLogin(
        database,
        {
          token: lockChallenge.challengeToken,
          code: generateTotpCodeAtStep(
            lockSecret.bytes,
            currentTotpStep(lockNow),
          ),
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: lockNow },
      );
      expect(afterDestroy).toEqual({
        ok: false,
        reason: "challenge_invalid",
      });

      const lockAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, lockAdmin.id),
            eq(auditLog.action, "admin.totp.failed"),
          ),
        );
      expect(lockAudits).toHaveLength(5);
      const lockoutAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, lockAdmin.id),
            eq(auditLog.action, "admin.login.lockout"),
          ),
        );
      expect(lockoutAudits).toHaveLength(1);

      const serialized = JSON.stringify([
        ...replayAudits.map((row) => row.details),
        ...lockAudits.map((row) => row.details),
      ]);
      expect(serialized).not.toContain(replaySecret.base32);
      expect(serialized).not.toContain(lockSecret.base32);
      expect(serialized).not.toContain(firstCode);
      expect(serialized).not.toContain(nextCode);
    },
    90_000,
  );

  it(
    "rejects wrong enrollment confirmation codes and counts them as failures",
    async () => {
      const admin = await createAdmin("staff");
      const now = new Date("2026-02-08T12:00:00.000Z");
      const challenge = await login(admin.email, PASSWORD, now);

      if (!challenge.ok || challenge.purpose !== "enroll") {
        throw new Error("Expected enroll challenge.");
      }

      const setup = await getAdminTotpEnrollmentSetup(
        database,
        challenge.challengeToken,
        { now },
      );

      if (!setup) {
        throw new Error("Setup failed.");
      }

      const secretBytes = base32Decode(setup.secret);
      const wrong = await confirmAdminTotpEnrollment(
        database,
        {
          token: challenge.challengeToken,
          code: wrongCode(secretBytes, now),
          requestedIp: REQUEST_IP,
        },
        { now },
      );

      expect(wrong).toEqual({ ok: false, reason: "invalid_code" });

      const afterWrong = await freshAdmin(admin.id);
      expect(afterWrong.totpEnabledAt).toBeNull();
      expect(afterWrong.failedLoginCount).toBe(1);

      const [challengeRow] = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, admin.id))
        .limit(1);
      expect(challengeRow.attempts).toBe(1);
      expect(challengeRow.usedAt).toBeNull();

      const correctCode = generateTotpCodeAtStep(
        secretBytes,
        currentTotpStep(now),
      );
      const confirmed = await confirmAdminTotpEnrollment(
        database,
        {
          token: challenge.challengeToken,
          code: correctCode,
          requestedIp: REQUEST_IP,
        },
        { now },
      );

      expect(confirmed.ok).toBe(true);

      const failedAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.totp.failed"),
          ),
        );
      expect(failedAudits).toHaveLength(1);
      expect(failedAudits[0].details).toMatchObject({
        method: "totp",
        reason: "mismatch",
      });
    },
    60_000,
  );

  it(
    "uses recovery codes once, records audit events, and returns the remaining count",
    async () => {
      const admin = await createAdmin("owner");
      const now = new Date("2026-02-09T12:00:00.000Z");
      const enrollment = await enrollAdmin(admin.id, admin.email, now);
      const [firstCode, secondCode] = enrollment.recoveryCodes;
      const firstRecoveryNow = new Date(now.getTime() + 60_000);
      const challenge = await login(
        admin.email,
        PASSWORD,
        firstRecoveryNow,
      );

      if (!challenge.ok || challenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      const firstUse = await useAdminRecoveryCode(
        database,
        {
          token: challenge.challengeToken,
          code: firstCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: firstRecoveryNow },
      );

      expect(firstUse).toMatchObject({
        ok: true,
        remainingRecoveryCodes: 7,
      });

      const [usedRow] = await database
        .select()
        .from(adminRecoveryCodes)
        .where(
          and(
            eq(adminRecoveryCodes.adminUserId, admin.id),
            eq(adminRecoveryCodes.codeHash, hashRecoveryCode(firstCode)),
          ),
        )
        .limit(1);
      expect(usedRow.usedAt?.getTime()).toBe(firstRecoveryNow.getTime());

      const secondRecoveryNow = new Date(now.getTime() + 120_000);
      const secondChallenge = await login(
        admin.email,
        PASSWORD,
        secondRecoveryNow,
      );

      if (!secondChallenge.ok || secondChallenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      const reused = await useAdminRecoveryCode(
        database,
        {
          token: secondChallenge.challengeToken,
          code: firstCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: secondRecoveryNow },
      );

      expect(reused).toEqual({ ok: false, reason: "invalid_code" });

      const secondUse = await useAdminRecoveryCode(
        database,
        {
          token: secondChallenge.challengeToken,
          code: secondCode,
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now: secondRecoveryNow },
      );

      expect(secondUse).toMatchObject({
        ok: true,
        remainingRecoveryCodes: 6,
      });

      const unusedRows = await database
        .select({ value: count() })
        .from(adminRecoveryCodes)
        .where(
          and(
            eq(adminRecoveryCodes.adminUserId, admin.id),
            sql`${adminRecoveryCodes.usedAt} IS NULL`,
          ),
        );
      expect(Number(unusedRows[0]?.value ?? 0)).toBe(6);

      const audits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.recovery_code_used"),
          ),
        );
      expect(audits).toHaveLength(2);

      const failedAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.totp.failed"),
          ),
        );
      expect(failedAudits).toHaveLength(1);
      expect(failedAudits[0].details).toMatchObject({
        method: "recovery_code",
        reason: "recovery_invalid",
      });

      const serialized = JSON.stringify(
        [...audits, ...failedAudits].map((row) => row.details),
      );
      expect(serialized).not.toContain(firstCode);
      expect(serialized).not.toContain(secondCode);
      expect(serialized).not.toContain(enrollment.secret.base32);
      expect(serialized).not.toContain(enrollment.session.sessionToken);
    },
    90_000,
  );

  it(
    "rejects expired or wrong-purpose challenges",
    async () => {
      const enrollAdminRow = await createAdmin("staff");
      const now = new Date("2026-02-10T12:00:00.000Z");
      const enrollChallenge = await login(
        enrollAdminRow.email,
        PASSWORD,
        now,
      );

      if (!enrollChallenge.ok || enrollChallenge.purpose !== "enroll") {
        throw new Error("Expected enroll challenge.");
      }

      expect(
        await getAdminChallengeContext(
          database,
          enrollChallenge.challengeToken,
          {
            now: new Date(
              now.getTime() + ADMIN_LOGIN_CHALLENGE_TTL_MS + 1,
            ),
          },
        ),
      ).toBeNull();

      const verifyOnEnroll = await verifyAdminTotpLogin(
        database,
        {
          token: enrollChallenge.challengeToken,
          code: "123456",
          requestedIp: REQUEST_IP,
          userAgent: USER_AGENT,
        },
        { now },
      );
      expect(verifyOnEnroll).toEqual({
        ok: false,
        reason: "challenge_invalid",
      });

      const secret = newTotpSecret();
      const enrolledAdmin = await createAdmin("staff", {
        totpSecret: secret.base32,
      });
      const verifyChallenge = await login(
        enrolledAdmin.email,
        PASSWORD,
        now,
      );

      if (!verifyChallenge.ok || verifyChallenge.purpose !== "verify") {
        throw new Error("Expected verify challenge.");
      }

      const confirmOnVerify = await confirmAdminTotpEnrollment(
        database,
        {
          token: verifyChallenge.challengeToken,
          code: generateTotpCodeAtStep(
            secret.bytes,
            currentTotpStep(now),
          ),
          requestedIp: REQUEST_IP,
        },
        { now },
      );
      expect(confirmOnVerify).toEqual({
        ok: false,
        reason: "challenge_invalid",
      });
    },
    60_000,
  );

  it(
    "resets an admin's authenticator, removes codes, challenges and sessions, writes an audit entry, and forces enrollment again",
    async () => {
      const admin = await createAdmin("owner");
      const now = new Date("2026-02-11T12:00:00.000Z");
      const enrollment = await enrollAdmin(admin.id, admin.email, now);
      const auditCountBefore = await database
        .select({ value: count() })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.totp.reset"),
          ),
        );
      expect(Number(auditCountBefore[0]?.value ?? 0)).toBe(0);

      const reset = await resetAdminTotp(
        database,
        { email: admin.email },
        { now: new Date(now.getTime() + 1000) },
      );

      expect(reset).toMatchObject({
        adminId: admin.id,
        email: admin.email,
      });

      const afterReset = await freshAdmin(admin.id);
      expect(afterReset.totpSecretEncrypted).toBeNull();
      expect(afterReset.totpEnabledAt).toBeNull();
      expect(afterReset.totpLastStep).toBeNull();

      const recoveryRows = await database
        .select()
        .from(adminRecoveryCodes)
        .where(eq(adminRecoveryCodes.adminUserId, admin.id));
      expect(recoveryRows).toHaveLength(0);

      const challengeRows = await database
        .select()
        .from(adminLoginChallenges)
        .where(eq(adminLoginChallenges.adminUserId, admin.id));
      expect(challengeRows).toHaveLength(0);

      const sessionRows = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));
      expect(sessionRows).toHaveLength(0);

      expect(
        await findAdminByAdminSession(
          database,
          enrollment.session.sessionToken,
          { now },
        ),
      ).toBeNull();

      const resetAudits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.totp.reset"),
          ),
        );
      expect(resetAudits).toHaveLength(1);
      const serialized = JSON.stringify(resetAudits[0].details);
      expect(serialized).not.toContain(enrollment.secret.base32);
      expect(serialized).not.toContain(enrollment.recoveryCodes[0]);

      const nextLogin = await login(
        admin.email,
        PASSWORD,
        new Date(now.getTime() + 60_000),
      );
      expect(nextLogin.ok).toBe(true);

      if (!nextLogin.ok) {
        throw new Error("Expected enrollment challenge.");
      }

      expect(nextLogin.purpose).toBe("enroll");
      expect(
        await resetAdminTotp(database, {
          email: uniqueEmail("missing-reset"),
        }),
      ).toBeNull();
    },
    90_000,
  );
});
