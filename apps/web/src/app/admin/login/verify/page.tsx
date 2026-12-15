import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAdminLoginChallengeInfo } from "@/lib/adminServer";
import { AdminAuthShell } from "../../admin-auth-shell";
import { VerifyTotpForm } from "./verify-form";

export const instant = false;

export const metadata: Metadata = {
  title: {
    absolute: "Verify your sign-in",
  },
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
};

export default async function AdminVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ recovery?: string }>;
}) {
  const info = await getAdminLoginChallengeInfo();

  if (!info) {
    redirect("/admin/login");
  }

  if (info.purpose === "enroll") {
    redirect("/admin/login/enroll");
  }

  const params = await searchParams;
  const mode = params.recovery === "1" ? "recovery" : "totp";

  return (
    <AdminAuthShell
      title="Verify your sign-in"
      description={
        mode === "recovery"
          ? "Enter one of your recovery codes."
          : "Enter the 6-digit code from your authenticator app."
      }
    >
      <VerifyTotpForm mode={mode} email={info.email} />
    </AdminAuthShell>
  );
}
