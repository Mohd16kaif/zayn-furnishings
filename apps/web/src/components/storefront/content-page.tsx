import type { ReactNode } from "react";

export function ContentPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="zf-section zf-page">
      <div className="zf-container">
        <h1>{title}</h1>
        <div className="zf-page__body">{children}</div>
      </div>
    </section>
  );
}
