"use client";

import { useEffect } from "react";
import { CloseIcon } from "./icons";

const DISMISSED_KEY = "zf-announcement-dismissed";
const DISMISSED_ATTRIBUTE = "data-zf-announcement-dismissed";

/**
 * Client-side close button for the announcement bar. The dismissal is keyed
 * by the hash of the current message, so a different message is shown again.
 * The hidden state lives on the document element and is applied with CSS, so
 * the server HTML and the hydrated markup stay identical. All storage access
 * is wrapped in try/catch for privacy modes.
 */
export function AnnouncementCloseButton({
  id,
  hash,
}: {
  id: string;
  hash: string;
}) {
  useEffect(() => {
    try {
      const root = document.documentElement;

      if (window.localStorage.getItem(DISMISSED_KEY) === hash) {
        root.setAttribute(DISMISSED_ATTRIBUTE, "true");
      } else {
        root.removeAttribute(DISMISSED_ATTRIBUTE);
      }
    } catch {
      // Storage may be unavailable; the bar can still be dismissed.
    }
  }, [hash]);

  function handleClose() {
    try {
      window.localStorage.setItem(DISMISSED_KEY, hash);
    } catch {
      // Storage may be unavailable; the bar can still be dismissed.
    }

    document.documentElement.setAttribute(DISMISSED_ATTRIBUTE, "true");
  }

  return (
    <button
      type="button"
      className="zf-announce-bar__close"
      aria-label="Close announcement"
      aria-controls={id}
      onClick={handleClose}
    >
      <CloseIcon />
    </button>
  );
}
