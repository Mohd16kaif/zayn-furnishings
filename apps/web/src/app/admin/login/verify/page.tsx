import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { BRAND } from "@/config/brand";
import { getAdminLoginChallengeInfo } from "@/lib/adminServer";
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
            Verify your sign-in
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {mode === "recovery"
              ? "Enter one of your recovery codes."
              : "Enter the 6-digit code from your authenticator app."}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
          <VerifyTotpForm mode={mode} email={info.email} />
        </div>
      </div>
    </main>
  );
}
