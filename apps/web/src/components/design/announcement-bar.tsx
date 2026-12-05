import Link from "next/link";
import {
  announcementMessageHash,
  type AnnouncementBarConfig,
} from "@zayn/shared";
import { AnnouncementCloseButton } from "./announcement-close-button";
import { LegacyAnnouncementBar } from "./legacy-announcement-bar";

/**
 * Slim, owner-editable announcement bar rendered above the header.
 *
 * The API only returns an announcement when it is enabled, has a message and
 * sits inside its date window, so this component renders nothing otherwise.
 * The text is rendered as plain text (never HTML). A small inline script hides
 * a previously dismissed message before paint to avoid a flash.
 */
export function AnnouncementBar({
  announcement,
}: {
  announcement: AnnouncementBarConfig | null;
}) {
  const message = announcement?.message.trim() ?? "";

  if (!announcement || !message) {
    return <LegacyAnnouncementBar />;
  }

  const hash = announcementMessageHash(message);
  const id = `zf-announcement-${hash}`;
  const linkLabel = announcement.link_label?.trim() ?? "";
  const linkPath = announcement.link_path?.trim() ?? "";
  const showLink = Boolean(linkLabel && linkPath);

  const script = `(function(){try{var key=${JSON.stringify(
    hash,
  )};var root=document.documentElement;if(window.localStorage.getItem("zf-announcement-dismissed")===key){root.setAttribute("data-zf-announcement-dismissed","true");}else{root.removeAttribute("data-zf-announcement-dismissed");}}catch(e){}})();`;

  return (
    <>
      <div
        id={id}
        className={`zf-announce-bar zf-announce-bar--${announcement.style}`}
        role="region"
        aria-label="Announcement"
        data-announcement-hash={hash}
      >
        <span className="zf-announce-bar__spacer" aria-hidden="true" />
        <p className="zf-announce-bar__text">
          <span>{message}</span>
          {showLink ? (
            <Link className="zf-announce-bar__link" href={linkPath}>
              {linkLabel}
            </Link>
          ) : null}
        </p>
        <AnnouncementCloseButton id={id} hash={hash} />
      </div>
      <script dangerouslySetInnerHTML={{ __html: script }} />
    </>
  );
}
