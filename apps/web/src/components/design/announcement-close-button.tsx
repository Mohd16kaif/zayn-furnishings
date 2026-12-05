"use client";

import { CloseIcon } from "./icons";

/**
 * Client-side close button for the announcement bar. The dismissal is keyed
 * by the hash of the current message, so a different message is shown again.
 * All storage access is wrapped in try/catch for privacy modes.
 */
export function AnnouncementCloseButton({
  id,
  hash,
}: {
  id: string;
  hash: string;
}) {
  function handleClose() {
    try {
      window.localStorage.setItem("zf-announcement-dismissed", hash);
    } catch {
      // Storage may be unavailable; the bar can still be dismissed.
    }

    const bar = document.getElementById(id);

    if (bar) {
      bar.style.display = "none";
    }
  }

  return (
    <button
      type="button"
      className="zf-announce-bar__close"
      aria-label="Close announcement"
      onClick={handleClose}
    >
      <CloseIcon />
    </button>
  );
}
