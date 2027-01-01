import { eq } from "drizzle-orm";
import { adminUsers } from "../db/schema";
import { HttpError, type Executor } from "./adminCatalog";
import { base32Decode, decryptAdminSecret, verifyTotpCode } from "./totp";

export async function verifyDangerTotp(
  executor: Executor,
  options: {
    adminId: string;
    code: string;
    authSecret: string;
    now: Date;
    subject: string;
  },
): Promise<string> {
  const [admin] = await executor
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, options.adminId))
    .for("update");

  if (!admin || admin.role !== "owner" || !admin.isActive) {
    throw new HttpError(
      403,
      `Only an active owner can delete ${options.subject}.`,
    );
  }

  if (!admin.totpEnabledAt || !admin.totpSecretEncrypted) {
    throw new HttpError(
      400,
      `Set up an authenticator app before deleting ${options.subject}.`,
    );
  }

  const secretText = decryptAdminSecret(
    admin.totpSecretEncrypted,
    options.authSecret,
  );

  if (!secretText) {
    throw new HttpError(
      400,
      "The authenticator secret could not be read.",
    );
  }

  let secret: Buffer;

  try {
    secret = base32Decode(secretText);
  } catch {
    throw new HttpError(
      400,
      "The authenticator secret could not be read.",
    );
  }

  const verified = verifyTotpCode({
    secret,
    code: options.code,
    now: options.now,
    lastUsedStep: admin.dangerTotpLastStep ?? null,
  });

  if (!verified.ok) {
    if (verified.reason === "replayed") {
      throw new HttpError(
        409,
        "This authenticator code was already used. Wait for the next code and try again.",
      );
    }

    throw new HttpError(
      400,
      verified.reason === "invalid_format"
        ? "Enter the current 6-digit authenticator code."
        : "The authenticator code is incorrect.",
    );
  }

  await executor
    .update(adminUsers)
    .set({ dangerTotpLastStep: verified.step })
    .where(eq(adminUsers.id, admin.id));

  return admin.id;
}
