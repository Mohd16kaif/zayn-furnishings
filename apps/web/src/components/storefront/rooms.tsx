import Link from "next/link";
import { Reveal } from "@/components/motion/reveal";
import { ArrowRightIcon } from "@/components/design/icons";
import { SmartImage } from "@/components/design/smart-image";

export type RoomTone = 1 | 2 | 3 | 4 | 5 | 6;

export type RoomLink = {
  label: string;
  href: string;
};

export type RoomTile = {
  name: string;
  href: string;
  /** Pre-formatted piece count (e.g. "2 pieces"); hidden when null. */
  count?: string | null;
  tone: RoomTone;
  image?: string | null;
  focalX?: number;
  focalY?: number;
  alt?: string;
  imageFit?: "cover" | "contain";
  mat?: boolean;
  links?: RoomLink[];
};

export function Rooms({
  images = [],
  tiles,
}: {
  images?: Array<string | null>;
  tiles: RoomTile[];
}) {
  if (tiles.length === 0) {
    return null;
  }

  return (
    <section className="zf-section" id="rooms" aria-labelledby="rooms-title">
      <div className="zf-container">
        <Reveal className="zf-section-head" variant="fade">
          <div className="zf-section-head__copy">
            <span className="zf-eyebrow">Shop by room</span>
            <h2 className="zf-heading" id="rooms-title">
              Rooms that feel collected, never staged.
            </h2>
          </div>
          <p className="zf-lede" style={{ maxWidth: 380 }}>
            Start with a room, then let each piece find its place. Every
            collection is built to layer easily with what you already love.
          </p>
        </Reveal>

        <Reveal variant="rise">
          <div className="zf-rooms zf-rooms--editorial">
            {tiles.map((room, index) => {
              const roomSizes =
                index === 0
                  ? "(max-width: 560px) calc(100vw - 40px), (max-width: 1023px) calc(100vw - 48px), min(50vw, 630px)"
                  : index === 2 || index === 3
                    ? "(max-width: 560px) calc(100vw - 40px), (max-width: 1023px) calc(50vw - 31px), min(25vw, 315px)"
                    : "(max-width: 560px) calc(100vw - 40px), (max-width: 1023px) calc(50vw - 31px), min(50vw, 630px)";
              const showOnMat =
                room.imageFit === "contain" || Boolean(room.mat);

              return (
                <article
                  className={`zf-room zf-room--editorial${
                    showOnMat ? " zf-room--mat" : ""
                  }`}
                  key={`${room.name}-${index}`}
                >
                  <Link
                    className="zf-room__main"
                    href={room.href}
                    prefetch={false}
                    aria-label={`Shop ${room.name}`}
                  >
                    <div className="zf-room__media">
                      <SmartImage
                        src={room.image ?? images[index] ?? undefined}
                        alt={room.alt ?? `${room.name} collection`}
                        sizes={roomSizes}
                        tone={room.tone}
                        label={room.name}
                        focalX={room.focalX}
                        focalY={room.focalY}
                        fit={room.imageFit ?? "cover"}
                      />
                    </div>
                    <span className="zf-room__shade" aria-hidden="true" />
                  </Link>

                  <div className="zf-room__content">
                    <div className="zf-room__copy">
                      <span className="zf-room__name">{room.name}</span>
                      {room.count ? (
                        <span className="zf-room__count">{room.count}</span>
                      ) : null}
                      {room.links && room.links.length > 0 ? (
                        <ul
                          className="zf-room__links"
                          aria-label={`${room.name} categories`}
                        >
                          {room.links.map((link) => (
                            <li key={link.href}>
                              <Link href={link.href} prefetch={false}>
                                {link.label}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <span className="zf-room__explore" aria-hidden="true">
                      <span>Explore</span>
                      <ArrowRightIcon aria-hidden="true" />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
