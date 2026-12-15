import Image from "next/image";
import type { ReactNode } from "react";
import { BRAND } from "@/config/brand";

export function AdminAuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-100 px-4 py-3 sm:px-6 sm:py-6">
      <div className="w-full max-w-md">
        <div className="mb-3 text-center sm:mb-5">
          <Image
            src="/brand/mark-light.png"
            alt={BRAND.name}
            width={512}
            height={334}
            className="mx-auto h-8 w-auto sm:h-9"
            priority
          />
          <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-400 sm:mt-2">
            {BRAND.name}
          </p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-stone-900">
            {title}
          </h1>
          <p className="mt-1 text-sm leading-5 text-stone-600">{description}</p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
          {children}
        </div>
      </div>
    </main>
  );
}
