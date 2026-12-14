import { sql } from "drizzle-orm";
import { env } from "../config/env";
import { connection, db } from "../db/client";
import { adminUsers } from "../db/schema";
import { normalizeAdminEmail } from "../lib/adminAuth";
import { createAdminSetPasswordToken } from "../lib/adminAuthService";

async function main() {
  const email = normalizeAdminEmail(env.OWNER_EMAIL);

  if (!email) {
    console.error("OWNER_EMAIL is required.");
    process.exitCode = 1;
    return;
  }

  if (!db) {
    console.error("DATABASE_URL is required.");
    process.exitCode = 1;
    return;
  }

  const inserted = await db
    .insert(adminUsers)
    .values({
      email,
      role: "owner",
      isActive: true,
    })
    .onConflictDoNothing({ target: adminUsers.email })
    .returning({ id: adminUsers.id });

  let adminId = inserted[0]?.id ?? null;

  if (adminId) {
    console.log(`Owner admin created: ${email}`);
  } else {
    const [existing] = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(sql`lower(${adminUsers.email}) = ${email}`)
      .limit(1);

    if (!existing) {
      console.error("Owner admin bootstrap failed.");
      process.exitCode = 1;
      return;
    }

    adminId = existing.id;
    console.log(`Owner admin already existed: ${email}`);
  }

  const { token, expiresAt } = await createAdminSetPasswordToken(
    db,
    adminId,
  );
  const origin = env.WEB_ORIGIN.replace(/\/+$/, "");

  console.log(
    `One-time set-password link (valid until ${expiresAt.toISOString()}):`,
  );
  console.log(
    `${origin}/admin/reset-password?token=${encodeURIComponent(token)}`,
  );
  console.log(
    "This link is secret, send it privately. It can be used once.",
  );
}

main()
  .catch(() => {
    console.error("Owner admin bootstrap failed.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection?.end();
  });
