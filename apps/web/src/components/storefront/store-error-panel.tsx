"use client";

export function StoreErrorPanel({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="zf-catalog zf-notfound">
      <div className="zf-container">
        <div className="zf-notfound__inner">
          <span className="zf-eyebrow">One moment</span>
          <h1>This page couldn&apos;t load.</h1>
          <p>Something interrupted the page. Please try again.</p>

          <div className="zf-notfound__actions">
            <button
              type="button"
              className="zf-btn zf-btn--primary"
              onClick={onRetry}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
