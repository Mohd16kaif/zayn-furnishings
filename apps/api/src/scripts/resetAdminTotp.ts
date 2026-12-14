import { env } from "../config/env";
import { connection, db } from "../db/client";
import { normalizeAdminEmail } from "../lib/adminAuth";
import { resetAdminTotp } from "../lib/adminAuthService";

async function main(): Promise<void> {
  if (!db) {
    console.error("DATABASE_URL is required.");
    process.exitCode = 1;
    return;
  }

  const email = normalizeAdminEmail(env.OWNER_EMAIL);

  if (!email) {
    console.error("OWNER_EMAIL is required.");
    process.exitCode = 1;
    return;
  }

  const reset = await resetAdminTotp(db, { email });

  if (!reset) {
    console.error("Admin account was not found.");
    process.exitCode = 1;
    return;
  }

  console.log(
    "Admin authenticator reset. The next sign-in will require setup again.",
  );
}

main()
  .catch((error) => {
    console.error(
      "Admin authenticator reset failed:",
      error instanceof Error ? error.name : "unknown_error",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection?.end();
  });
