export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function scrollElementIntoView(element: Element | null): void {
  if (!element) {
    return;
  }

  element.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "center",
    inline: "nearest",
  });
}

export function focusFieldById(id: string): void {
  const element = document.getElementById(id);

  if (!element) {
    return;
  }

  scrollElementIntoView(element);

  window.requestAnimationFrame(() => {
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  });
}
