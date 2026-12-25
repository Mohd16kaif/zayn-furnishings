"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Reveal } from "@/components/motion/reveal";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/design/icons";
import {
  ProductCard,
  type ProductCardData,
} from "./product-card";

type DragState = {
  active: boolean;
  dragging: boolean;
  pointerId: number | null;
  startX: number;
  scrollLeft: number;
};

const DRAG_THRESHOLD_PX = 6;

export function FeaturedCarousel({
  products,
  heading,
  lede = null,
  eyebrow = "Featured pieces",
  sectionId = "featured",
  viewAllHref = null,
  viewAllLabel = "View all",
  carouselLabel = "Featured pieces",
  allowTwoRows = false,
}: {
  products: ProductCardData[];
  heading: string;
  lede?: string | null;
  eyebrow?: string;
  sectionId?: string;
  viewAllHref?: string | null;
  viewAllLabel?: string;
  carouselLabel?: string;
  allowTwoRows?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState>({
    active: false,
    dragging: false,
    pointerId: null,
    startX: 0,
    scrollLeft: 0,
  });
  const suppressClickRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(true);

  useEffect(() => {
    const track = trackRef.current;

    if (!track) {
      return;
    }

    function updateEdges() {
      if (!track) {
        return;
      }
      setCanPrev(track.scrollLeft > 8);
      setCanNext(track.scrollLeft + track.clientWidth < track.scrollWidth - 8);
    }

    updateEdges();
    track.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges);

    return () => {
      track.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
    };
  }, [products.length]);

  if (products.length === 0) {
    return null;
  }

  const twoRows = allowTwoRows && products.length >= 8;

  function scrollByCard(direction: -1 | 1) {
    const track = trackRef.current;

    if (!track) {
      return;
    }

    const card = track.querySelector<HTMLElement>(".zf-product");
    const gap =
      Number.parseFloat(getComputedStyle(track).columnGap) || 20;
    const distance = card
      ? card.getBoundingClientRect().width + gap
      : track.clientWidth * 0.8;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    track.scrollBy({
      left: distance * direction,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0) {
      return;
    }

    const track = trackRef.current;

    if (!track) {
      return;
    }

    suppressClickRef.current = false;
    dragRef.current = {
      active: true,
      dragging: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollLeft: track.scrollLeft,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;

    if (!state.active || state.pointerId !== event.pointerId) {
      return;
    }

    const track = trackRef.current;

    if (!track) {
      return;
    }

    const distance = event.clientX - state.startX;

    if (!state.dragging) {
      if (Math.abs(distance) < DRAG_THRESHOLD_PX) {
        return;
      }

      state.dragging = true;
      suppressClickRef.current = true;
      setDragging(true);

      if (!track.hasPointerCapture(event.pointerId)) {
        track.setPointerCapture(event.pointerId);
      }
    }

    track.scrollLeft = state.scrollLeft - distance;
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;

    if (!state.active || state.pointerId !== event.pointerId) {
      return;
    }

    const wasDragging = state.dragging;
    dragRef.current = {
      active: false,
      dragging: false,
      pointerId: null,
      startX: 0,
      scrollLeft: 0,
    };
    setDragging(false);

    const track = trackRef.current;

    if (track?.hasPointerCapture(event.pointerId)) {
      track.releasePointerCapture(event.pointerId);
    }

    if (!wasDragging) {
      suppressClickRef.current = false;
    }
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClickRef.current) {
      return;
    }

    suppressClickRef.current = false;

    if (event.detail === 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <section
      className="zf-section"
      id={sectionId}
      aria-labelledby={`${sectionId}-title`}
    >
      <div className="zf-container">
        <Reveal variant="fade">
          <div className="zf-carousel-head">
            <div className="zf-carousel-head__copy">
              <span className="zf-eyebrow">{eyebrow}</span>
              <h2 className="zf-heading" id={`${sectionId}-title`}>
                {heading}
              </h2>
              {lede ? (
                <p className="zf-lede" style={{ maxWidth: 540 }}>
                  {lede}
                </p>
              ) : null}
            </div>
            <div className="zf-carousel-head__actions">
              {viewAllHref ? (
                <a
                  className="zf-info-card__link zf-carousel__view-all"
                  href={viewAllHref}
                >
                  {viewAllLabel}
                  <ArrowRightIcon aria-hidden="true" />
                </a>
              ) : null}
              <div className="zf-carousel-nav">
                <button
                  type="button"
                  className="zf-round-btn"
                  aria-label="Previous pieces"
                  disabled={!canPrev}
                  onClick={() => scrollByCard(-1)}
                >
                  <ArrowLeftIcon />
                </button>
                <button
                  type="button"
                  className="zf-round-btn"
                  aria-label="Next pieces"
                  disabled={!canNext}
                  onClick={() => scrollByCard(1)}
                >
                  <ArrowRightIcon />
                </button>
              </div>
            </div>
          </div>
        </Reveal>

        <div
          ref={trackRef}
          className={`zf-carousel${twoRows ? " zf-carousel--two-row" : ""}${
            dragging ? " is-dragging" : ""
          }`}
          role="region"
          aria-label={`${carouselLabel} carousel`}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={endDrag}
          onClickCapture={onClickCapture}
          onDragStart={(event) => event.preventDefault()}
        >
          {products.map((product) => (
            <ProductCard key={product.id} product={product} layout="carousel" />
          ))}
        </div>
        {canNext ? (
          <p className="zf-carousel-hint">
            Swipe for more
            <ArrowRightIcon aria-hidden="true" />
          </p>
        ) : null}
      </div>
    </section>
  );
}
