import type { Metadata } from "next";
import { AdminAuthShell } from "../admin-auth-shell";
import { ForgotPasswordForm } from "./forgot-password-form";

export const instant = false;

export const metadata: Metadata = {
  title: {
    absolute: "Forgot password",
  },
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
};

export default function AdminForgotPasswordPage() {
  return (
    <AdminAuthShell
      title="Forgot password"
      description="Enter your admin email and we will send a reset link if an admin account matches."
    >
      <ForgotPasswordForm />
    </AdminAuthShell>
  );
}
