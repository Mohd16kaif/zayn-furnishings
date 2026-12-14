import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import type { Database } from "../src/db/client";
import {
  adminPasswordTokens,
  adminSessions,
  adminUsers,
  auditLog,
} from "../src/db/schema";
import {
  ADMIN_LOGIN_LOCK_MS,
  ADMIN_PASSWORD_RESET_TTL_MS,
  ADMIN_PASSWORD_SET_TTL_MS,
  adminSessionExpiry,
  hashAdminPasswordToken,
  hashAdminSessionToken,
} from "../src/lib/adminAuth";
import {
  createAdminSetPasswordToken,
  findAdminByAdminSession,
  loginAdmin,
  requestAdminPasswordReset,
  resetAdminPassword,
  revokeAdminSession,
  validateAdminPasswordToken,
} from "../src/lib/adminAuthService";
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

async function createAdmin(
  role: "owner" | "staff",
  options: {
    isActive?: boolean;
    password?: string | null;
  } = {},
) {
  const email = uniqueEmail(role);
  const isActive = options.isActive ?? true;
  const password = options.password === undefined ? PASSWORD : options.password;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email,
      role,
      isActive,
      passwordHash: password ? sharedPasswordHash : null,
      passwordSetAt: password ? new Date() : null,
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

describeWithDatabase("admin password auth database behavior", () => {
  it(
    "logs in with a password and creates hashed sessions with the existing expiry",
    async () => {
      const admin = await createAdmin("owner");
      const now = new Date("2026-02-01T12:00:00.000Z");
      const first = await login(admin.email, PASSWORD, now);

      expect(first.ok).toBe(true);

      if (!first.ok) {
        throw new Error("Login failed.");
      }

      expect(first.admin.role).toBe("owner");
      expect(first.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(first.expiresAt.getTime()).toBe(
        adminSessionExpiry(now).getTime(),
      );

      const [session] = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id))
        .orderBy(desc(adminSessions.createdAt))
        .limit(1);

      expect(session.tokenHash).not.toBe(first.sessionToken);
      expect(session.tokenHash).toBe(
        hashAdminSessionToken(first.sessionToken),
      );
      expect(session.expiresAt.getTime()).toBe(
        now.getTime() + 7 * 24 * 60 * 60 * 1000,
      );
      expect(session.lastUsedAt.getTime()).toBe(now.getTime());

      const second = await login(
        admin.email,
        PASSWORD,
        new Date(now.getTime() + 60_000),
      );

      expect(second.ok).toBe(true);

      if (!second.ok) {
        throw new Error("Second login failed.");
      }

      expect(second.sessionToken).not.toBe(first.sessionToken);

      const sessions = await database
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));

      expect(sessions).toHaveLength(2);
      expect(new Set(sessions.map((row) => row.id)).size).toBe(2);

      const [adminRow] = await database
        .select()
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      expect(adminRow.failedLoginCount).toBe(0);
      expect(adminRow.lockedUntil).toBeNull();

      const audits = await database
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.adminUserId, admin.id),
            eq(auditLog.action, "admin.login"),
          ),
        );

      expect(audits.length).toBeGreaterThanOrEqual(2);
      const serialized = JSON.stringify(audits.map((row) => row.details));
      expect(serialized).not.toContain(PASSWORD);
      expect(serialized).not.toContain(first.sessionToken);
      expect(serialized).not.toContain(second.sessionToken);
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
      const unknown = await login(
        unknownEmail,
        PASSWORD,
        now,
      );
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
    },
    60_000,
  );

  it(
    "locks an account after five failed logins for 15 minutes and unlocks after the window",
    async () => {
      const admin = await createAdmin("staff");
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

      const unlocked = await login(
        admin.email,
        PASSWORD,
        new Date(now.getTime() + ADMIN_LOGIN_LOCK_MS + 1000),
      );

      expect(unlocked.ok).toBe(true);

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
    },
    60_000,
  );

  it(
    "creates hashed password tokens, expires and invalidates them, and resets once while killing sessions",
    async () => {
      const admin = await createAdmin("staff");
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

      const firstSession = await login(admin.email, PASSWORD, secondNow);
      const secondSession = await login(
        admin.email,
        PASSWORD,
        new Date(secondNow.getTime() + 1000),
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

      const reset = await resetAdminPassword(
        database,
        {
          token: secondToken,
          password: NEW_PASSWORD,
          requestedIp: REQUEST_IP,
        },
        { now: secondNow },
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
        secondNow.getTime(),
      );
      expect(updatedAdmin.failedLoginCount).toBe(0);
      expect(updatedAdmin.lockedUntil).toBeNull();

      const [usedRow] = await database
        .select()
        .from(adminPasswordTokens)
        .where(eq(adminPasswordTokens.id, rows[1].id))
        .limit(1);

      expect(usedRow.usedAt?.getTime()).toBe(secondNow.getTime());

      const [sessionsAfter] = await database
        .select({ value: count() })
        .from(adminSessions)
        .where(eq(adminSessions.adminUserId, admin.id));

      expect(Number(sessionsAfter?.value ?? 0)).toBe(0);
      expect(
        await findAdminByAdminSession(
          database,
          firstSession.sessionToken,
          { now: secondNow },
        ),
      ).toBeNull();
      expect(
        await findAdminByAdminSession(
          database,
          secondSession.sessionToken,
          { now: secondNow },
        ),
      ).toBeNull();

      const reused = await resetAdminPassword(
        database,
        {
          token: secondToken,
          password: "yet another strong password",
          requestedIp: REQUEST_IP,
        },
        { now: new Date(secondNow.getTime() + 1000) },
      );

      expect(reused).toEqual({ ok: false, reason: "invalid_token" });

      const loginAfterReset = await login(
        admin.email,
        NEW_PASSWORD,
        new Date(secondNow.getTime() + 2000),
      );

      expect(loginAfterReset.ok).toBe(true);

      const setNow = new Date(secondNow.getTime() + 3000);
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

      const serialized = JSON.stringify(audits.map((row) => row.details));
      expect(serialized).not.toContain(firstToken);
      expect(serialized).not.toContain(secondToken);
      expect(serialized).not.toContain(setToken);
      expect(serialized).not.toContain(NEW_PASSWORD);
    },
    90_000,
  );

  it(
    "expires and touches sessions, rejects deactivated admins, and deletes sessions on logout",
    async () => {
      const admin = await createAdmin("staff");
      const now = new Date("2026-02-05T12:00:00.000Z");
      const loggedIn = await login(admin.email, PASSWORD, now);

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

      const second = await login(
        admin.email,
        PASSWORD,
        new Date(now.getTime() + 2 * 60_000),
      );

      expect(second.ok).toBe(true);

      if (!second.ok) {
        throw new Error("Second login failed.");
      }

      const revoked = await revokeAdminSession(
        database,
        second.sessionToken,
        { now: new Date(now.getTime() + 3 * 60_000) },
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
          now: new Date(now.getTime() + 3 * 60_000),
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
});
