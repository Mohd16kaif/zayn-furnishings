import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BRAND } from "@/config/brand";
import { ADMIN_INVALID_RESET_TOKEN_MESSAGE } from "@/lib/adminAuthMessages";
import { isAdminPasswordTokenValid } from "@/lib/adminServer";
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
    <main className="flex min-h-screen items-center justify-center bg-stone-100 px-6 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Image
            src="/brand/mark-light.png"
            alt={BRAND.name}
            width={512}
            height={334}
            className="mx-auto h-12 w-auto"
            priority
          />
          <p className="mt-4 text-xs font-semibold uppercase tracking-[0.25em] text-stone-400">
            {BRAND.name}
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-stone-900">
            Reset password
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Choose a new password for your admin account.
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
          {valid ? (
            <ResetPasswordForm token={token} />
          ) : (
            <div className="space-y-5">
              <p
                role="alert"
                className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700"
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
        </div>
      </div>
    </main>
  );
}
