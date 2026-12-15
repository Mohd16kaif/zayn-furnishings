import type { Metadata } from "next";
import { redirect } from "next/navigation";
import qrcode from "qrcode-generator";
import {
  getAdminEnrollmentSetupInfo,
  getAdminLoginChallengeInfo,
} from "@/lib/adminServer";
import { AdminAuthShell } from "../../admin-auth-shell";
import { EnrollTotpForm } from "./enroll-form";

export const instant = false;

export const metadata: Metadata = {
  title: {
    absolute: "Set up your authenticator",
  },
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
};

function renderQrSvg(value: string): string {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();

  return qr.createSvgTag({
    cellSize: 4,
    margin: 2,
    scalable: true,
  });
}

export default async function AdminEnrollPage() {
  const info = await getAdminLoginChallengeInfo();

  if (!info) {
    redirect("/admin/login");
  }

  if (info.purpose === "verify") {
    redirect("/admin/login/verify");
  }

  const setup = await getAdminEnrollmentSetupInfo();

  if (!setup) {
    redirect("/admin/login");
  }

  return (
    <AdminAuthShell
      title="Set up your authenticator"
      description="Scan the QR code with your authenticator app, or enter the secret key manually."
    >
      <EnrollTotpForm
        secret={setup.secret}
        qrSvg={renderQrSvg(setup.otpauthUri)}
        account={setup.account}
        issuer={setup.issuer}
      />
    </AdminAuthShell>
  );
}
