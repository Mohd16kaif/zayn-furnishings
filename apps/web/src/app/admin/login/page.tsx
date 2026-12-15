import type { Metadata } from "next";
import { AdminAuthShell } from "../admin-auth-shell";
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
    <AdminAuthShell
      title="Admin sign in"
      description="Sign in with your email and password."
    >
      <LoginForm
        expired={reason === "expired"}
        passwordUpdated={reason === "updated"}
      />
    </AdminAuthShell>
  );
}
