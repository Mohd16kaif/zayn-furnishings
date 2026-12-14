import { randomBytes } from "node:crypto";
import { env } from "../config/env";
import { connection, db } from "../db/client";
import { adminUsers } from "../db/schema";
import { normalizeAdminEmail } from "../lib/adminAuth";
import {
  loginAdmin,
  verifyAdminTotpLogin,
} from "../lib/adminAuthService";
import { hashPassword } from "../lib/passwordHash";
import {
  base32Encode,
  encryptAdminSecret,
  generateTotpCodeForTime,
  generateTotpSecret,
} from "../lib/totp";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const SCRATCH_ADMIN_EMAIL = "e2e-scratch-owner@example.com";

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

async function main(): Promise<void> {
  if (env.APP_ENV !== "development") {
    console.error(
      "Refusing to mint a dev admin session outside APP_ENV=development.",
    );
    process.exitCode = 1;
    return;
  }

  if (!isLocalDatabaseUrl(env.DATABASE_URL)) {
    console.error(
      "Refusing to mint a dev admin session: DATABASE_URL must point at localhost or 127.0.0.1.",
    );
    process.exitCode = 1;
    return;
  }

  if (!db) {
    console.error("DATABASE_URL is required.");
    process.exitCode = 1;
    return;
  }

  const email =
    normalizeAdminEmail(process.env.E2E_ADMIN_EMAIL) ??
    SCRATCH_ADMIN_EMAIL;
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);
  const now = new Date();
  const totpSecret = generateTotpSecret();
  const totpSecretEncrypted = encryptAdminSecret(
    base32Encode(totpSecret),
    env.ADMIN_AUTH_SECRET,
  );

  await db
    .insert(adminUsers)
    .values({
      email,
      role: "owner",
      isActive: true,
      passwordHash,
      passwordSetAt: now,
      failedLoginCount: 0,
      lockedUntil: null,
      totpSecretEncrypted,
      totpEnabledAt: now,
      totpLastStep: null,
    })
    .onConflictDoUpdate({
      target: adminUsers.email,
      set: {
        role: "owner",
        isActive: true,
        passwordHash,
        passwordSetAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
        totpSecretEncrypted,
        totpEnabledAt: now,
        totpLastStep: null,
      },
    })
    .returning({ id: adminUsers.id });

  const challenge = await loginAdmin(
    db,
    {
      email,
      password,
      requestedIp: "127.0.0.1",
      userAgent: "admin:mint-dev-session",
    },
    { now },
  );

  if (!challenge.ok) {
    console.error("Dev admin session mint failed.");
    process.exitCode = 1;
    return;
  }

  const code = generateTotpCodeForTime(totpSecret, now);
  const result = await verifyAdminTotpLogin(
    db,
    {
      token: challenge.challengeToken,
      code,
      requestedIp: "127.0.0.1",
      userAgent: "admin:mint-dev-session",
    },
    { now },
  );

  if (!result.ok) {
    console.error("Dev admin session mint failed.");
    process.exitCode = 1;
    return;
  }

  console.error(
    `Dev admin session created for ${email}; expires ${result.expiresAt.toISOString()}.`,
  );
  console.log(result.sessionToken);
}

main()
  .catch(() => {
    console.error("Dev admin session mint failed.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection?.end();
  });
