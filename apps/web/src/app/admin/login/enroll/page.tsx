import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import qrcode from "qrcode-generator";
import { BRAND } from "@/config/brand";
import {
  getAdminEnrollmentSetupInfo,
  getAdminLoginChallengeInfo,
} from "@/lib/adminServer";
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
            Set up your authenticator
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Scan the QR code with your authenticator app, or enter the
            secret key manually.
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
          <EnrollTotpForm
            secret={setup.secret}
            qrSvg={renderQrSvg(setup.otpauthUri)}
            account={setup.account}
            issuer={setup.issuer}
          />
        </div>
      </div>
    </main>
  );
}
