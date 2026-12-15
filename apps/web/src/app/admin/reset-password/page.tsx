import type { Metadata } from "next";
import Link from "next/link";
import { ADMIN_INVALID_RESET_TOKEN_MESSAGE } from "@/lib/adminAuthMessages";
import { isAdminPasswordTokenValid } from "@/lib/adminServer";
import { AdminAuthShell } from "../admin-auth-shell";
import { ResetPasswordForm } from "./reset-password-form";

export const instant = false;

export const metadata: Metadata = {
  title: {
    absolute: "Reset password",
  },
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
};

export default async function AdminResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const valid = token ? await isAdminPasswordTokenValid(token) : false;

  return (
    <AdminAuthShell
      title="Reset password"
      description="Choose a new password for your admin account."
    >
      {valid ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="space-y-3 sm:space-y-4">
          <p
            role="alert"
            className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-700"
          >
            {ADMIN_INVALID_RESET_TOKEN_MESSAGE}
          </p>
          <Link
            href="/admin/forgot-password"
            className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Request a new reset link
          </Link>
          <div className="text-center text-sm">
            <Link
              href="/admin/login"
              className="font-medium text-stone-700 underline-offset-4 hover:underline"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      )}
    </AdminAuthShell>
  );
}
