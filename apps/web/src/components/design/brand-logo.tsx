import Image from "next/image";
import { BRAND } from "@/config/brand";

/*
 * The client's logo artwork is used unchanged. Two variants are rendered and
 * swapped with CSS against the pre-paint `data-zf-theme` attribute, so the
 * correct logo shows on the first paint with no flash of the wrong image.
 */

const MARK_DARK = {
  src: "/brand/mark-dark.png",
  width: 512,
  height: 353,
};
const MARK_LIGHT = {
  src: "/brand/mark-light.png",
  width: 512,
  height: 334,
};
const LOGO_DARK = {
  src: "/brand/logo-dark.png",
  width: 1200,
  height: 733,
};
const LOGO_LIGHT = {
  src: "/brand/logo-light.png",
  width: 1200,
  height: 725,
};

export function BrandMark({ priority = false }: { priority?: boolean }) {
  return (
    <span className="zf-brand__mark-wrap">
      <Image
        {...MARK_LIGHT}
        alt={BRAND.name}
        sizes="54px"
        priority={priority}
        className="zf-brand__mark zf-brand__mark--light"
      />
      <Image
        {...MARK_DARK}
        alt={BRAND.name}
        sizes="54px"
        priority={priority}
        className="zf-brand__mark zf-brand__mark--dark"
      />
    </span>
  );
}

export function BrandLockup({
  priority = false,
  variant = "theme",
}: {
  priority?: boolean;
  variant?: "theme" | "dark";
}) {
  if (variant === "dark") {
    return (
      <span className="zf-brand-lockup">
        <Image
          {...LOGO_DARK}
          alt={BRAND.name}
          sizes="(max-width: 700px) 60vw, 240px"
          priority={priority}
          className="zf-brand-lockup__img"
        />
      </span>
    );
  }

  return (
    <span className="zf-brand-lockup">
      <Image
        {...LOGO_LIGHT}
        alt={BRAND.name}
        sizes="(max-width: 700px) 60vw, 240px"
        priority={priority}
        className="zf-brand-lockup__img zf-brand-lockup__img--light"
      />
      <Image
        {...LOGO_DARK}
        alt={BRAND.name}
        sizes="(max-width: 700px) 60vw, 240px"
        priority={priority}
        className="zf-brand-lockup__img zf-brand-lockup__img--dark"
      />
    </span>
  );
}
