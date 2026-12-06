"use client";

import Image from "next/image";
import { useState } from "react";
import { focalObjectPosition } from "@/lib/imageFocus";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";

type SmartImageProps = {
  src?: string;
  alt: string;
  sizes: string;
  priority?: boolean;
  tone?: 1 | 2 | 3 | 4 | 5 | 6;
  className?: string;
  label?: string;
  focalX?: number | null;
  focalY?: number | null;
};

export function SmartImage({
  src,
  alt,
  sizes,
  priority = false,
  tone = 1,
  className = "",
  label = "Photo",
  focalX,
  focalY,
}: SmartImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveMediaImageSrc(src);
  const showImage = Boolean(resolvedSrc) && !failed;

  return (
    <div className={`zf-photo zf-photo--${tone} ${className}`.trim()}>
      {showImage ? (
        <Image
          src={resolvedSrc as string}
          alt={alt}
          fill
          sizes={sizes}
          priority={priority}
          className="zf-image"
          style={{ objectPosition: focalObjectPosition(focalX, focalY) }}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="zf-photo__placeholder" role="img" aria-label={alt}>
          <span className="zf-photo__label">{label}</span>
        </div>
      )}
    </div>
  );
}
