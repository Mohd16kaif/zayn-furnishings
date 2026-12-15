import type { Metadata } from "next";
import Image from "next/image";
import { BRAND } from "@/config/brand";
import { LoginForm } from "./login-form";

export const instant = false;

export const metadata: Metadata = {
  title: {
    absolute: "Admin sign in",
  },
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
};

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const params = await searchParams;
  const reason = typeof params.reason === "string" ? params.reason : "";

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
            Admin sign in
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Sign in with your email and password.
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
          <LoginForm
            expired={reason === "expired"}
            passwordUpdated={reason === "updated"}
          />
        </div>
      </div>
    </main>
  );
}
