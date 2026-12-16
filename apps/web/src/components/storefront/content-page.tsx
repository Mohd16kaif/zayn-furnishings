import type { ReactNode } from "react";

export function ContentPage({
  title,
  illustration = null,
  children,
}: {
  title: string;
  illustration?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className={`zf-section zf-page${illustration ? " zf-page--with-art" : ""}`}
    >
      <div className="zf-container">
        <div className="zf-page__layout">
          <div className="zf-page__copy">
            <h1>{title}</h1>
            <div className="zf-page__body">{children}</div>
          </div>
          {illustration ? (
            <div className="zf-page__art" aria-hidden="true">
              {illustration}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
