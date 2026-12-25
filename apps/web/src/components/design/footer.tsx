import Link from "next/link";
import type { PublicCategoryNode, PublicStoreSettings } from "@zayn/shared";
import { BRAND } from "@/config/brand";
import { BrandLockup } from "./brand-logo";

type FooterProps = {
  categories: PublicCategoryNode[];
  settings: PublicStoreSettings;
  showFaq: boolean;
  year: number;
};

type FooterLink = { label: string; href: string };

function uniqueLinks(links: FooterLink[]): FooterLink[] {
  const seen = new Set<string>();

  return links.filter((link) => {
    if (seen.has(link.href)) {
      return false;
    }

    seen.add(link.href);
    return true;
  });
}

function roomLinks(categories: PublicCategoryNode[]): FooterLink[] {
  return uniqueLinks(
    categories
      .filter(
        (category) =>
          category.slug !== "deals" && category.slug !== "sale",
      )
      .map((category) => ({
        label: category.name,
        href: `/c/${category.slug}`,
      })),
  );
}

function helpLinks(showFaq: boolean): FooterLink[] {
  return [
    { label: "Delivery", href: "/delivery" },
    { label: "Returns", href: "/returns" },
    ...(showFaq ? [{ label: "FAQ", href: "/faq" }] : []),
  ];
}

function legalLinks(): FooterLink[] {
  return [
    { label: "Privacy", href: "/privacy" },
    { label: "Terms", href: "/terms" },
  ];
}

export function Footer({
  categories,
  settings,
  showFaq,
  year,
}: FooterProps) {
  const shopLinks = roomLinks(categories);
  const columns: Array<{
    title: string;
    links: FooterLink[];
    className?: string;
  }> = [
    ...(shopLinks.length > 0
      ? [{ title: "Shop", links: shopLinks, className: "zf-footer__col--shop" }]
      : []),
    { title: "Help", links: helpLinks(showFaq) },
    { title: "Legal", links: legalLinks() },
  ];
  const phoneHref = settings.phone
    ? `tel:${settings.phone.replace(/[^\d+]/g, "")}`
    : null;

  return (
    <footer className="zf-footer" id="footer">
      <div className="zf-container">
        <div className="zf-footer__inner">
          <div className="zf-footer__brand">
            <Link
              className="zf-footer__logo"
              href="/"
              prefetch={false}
              aria-label={`${BRAND.name} home`}
            >
              <BrandLockup variant="dark" />
            </Link>
            <p className="zf-footer__blurb">
              Furniture delivered in Washington, D.C., Maryland and Virginia,
              setup included.
            </p>
            {settings.email || phoneHref ? (
              <div className="zf-footer__contact">
                {settings.email ? (
                  <a href={`mailto:${settings.email}`}>{settings.email}</a>
                ) : null}
                {settings.phone && phoneHref ? (
                  <a href={phoneHref}>{settings.phone}</a>
                ) : null}
              </div>
            ) : null}
          </div>

          {columns.map((column) => (
            <div
              className={`zf-footer__col${
                column.className ? ` ${column.className}` : ""
              }`}
              key={column.title}
            >
              <h3>{column.title}</h3>
              <ul>
                {column.links.map((link) => (
                  <li key={`${column.title}-${link.href}`}>
                    <Link href={link.href} prefetch={false}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="zf-footer__bottom">
          <p className="zf-footer__legal">
            &copy; {year} {settings.store_name}.
          </p>
        </div>
      </div>
    </footer>
  );
}
