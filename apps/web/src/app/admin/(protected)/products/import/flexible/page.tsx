import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/adminServer";
import { FlexibleImportProductsClient } from "./flexible-client";

export const instant = false;

export default async function AdminFlexibleProductImportPage() {
  const admin = await getCurrentAdmin();

  if (!admin) {
    redirect("/admin/login?reason=expired");
  }

  if (admin.role !== "owner") {
    return (
      <div>
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
          Catalog
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          Import supplier CSV
        </h1>
        <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-stone-900">
            Only the owner can import products
          </h2>
          <p className="mt-2 text-sm leading-6 text-stone-600" role="alert">
            Supplier mapping is available on the owner account. You can still
            view and edit products from the Products page.
          </p>
          <Link
            href="/admin/products"
            className="mt-5 inline-flex rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Back to Products
          </Link>
        </section>
      </div>
    );
  }

  return <FlexibleImportProductsClient />;
}
