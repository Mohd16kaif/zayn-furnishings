import { BrandLockup } from "@/components/design/brand-logo";
import { ThemeToggle } from "@/components/design/theme-toggle";

export function ComingSoon({
  email,
  phone,
}: {
  email: string;
  phone: string;
}) {
  return (
    <main className="zf-coming-soon" id="main">
      <ThemeToggle className="zf-coming-soon__toggle" />
      <div className="zf-coming-soon__inner">
        <div className="zf-coming-soon__lockup">
          <BrandLockup priority />
        </div>
        <h1 className="zf-coming-soon__title">Coming soon</h1>
        <p className="zf-lede zf-coming-soon__body">
          We are putting the finishing touches on our store. Please check back
          soon.
        </p>

        {email || phone ? (
          <div className="zf-coming-soon__contact">
            <p className="zf-coming-soon__contact-title">Questions?</p>
            {email ? (
              <p>
                <a href={`mailto:${email}`}>{email}</a>
              </p>
            ) : null}
            {phone ? (
              <p>
                <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}
