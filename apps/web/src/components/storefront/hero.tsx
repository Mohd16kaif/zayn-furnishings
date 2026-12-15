"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrefersReducedMotion } from "@/components/motion/use-prefers-reduced-motion";
import { Parallax } from "@/components/motion/parallax";
import { TextReveal } from "@/components/motion/text-reveal";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/design/icons";
import { SmartImage } from "@/components/design/smart-image";

export type HeroSlide = {
  title: string;
  subtitle?: string | null;
  eyebrow?: string | null;
  buttonText?: string | null;
  buttonLink?: string | null;
  secondaryText?: string | null;
  secondaryLink?: string | null;
  image?: string | null;
  focalX?: number;
  focalY?: number;
};

const AUTO_ADVANCE_MS = 7000;
const CROSSFADE_MS = 900;
const HERO_IMAGE_SIZES = "100vw";

function HeroCopy({ slide, index }: { slide: HeroSlide; index: number }) {
  return (
    <>
      {slide.eyebrow ? (
        <span className="zf-hero__eyebrow">{slide.eyebrow}</span>
      ) : null}
      <h1
        className="zf-hero__title"
        id="hero-title"
        aria-label={slide.title}
      >
        <TextReveal key={index} text={slide.title} />
      </h1>
      {slide.subtitle ? <p className="zf-hero__sub">{slide.subtitle}</p> : null}
      {slide.buttonText && slide.buttonLink ? (
        <div className="zf-hero__actions">
          <a className="zf-btn zf-btn--primary" href={slide.buttonLink}>
            {slide.buttonText}
            <ArrowRightIcon aria-hidden="true" />
          </a>
          {slide.secondaryText && slide.secondaryLink ? (
            <a className="zf-btn zf-btn--ghost" href={slide.secondaryLink}>
              {slide.secondaryText}
            </a>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * Homepage hero. Renders statically for a single slide; with two or more it
 * crossfades on a 7s timer that pauses on hover/focus and is disabled when
 * the visitor prefers reduced motion.
 */
export function Hero({ slides }: { slides: HeroSlide[] }) {
  const items = slides;
  const count = items.length;
  const reduceMotion = usePrefersReducedMotion();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [outgoing, setOutgoing] = useState<number[]>([]);
  const [preloadIndex, setPreloadIndex] = useState<number | null>(null);
  const activeRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(
    () => () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current = [];
    },
    [],
  );

  const goTo = useCallback(
    (nextIndex: number) => {
      const current = activeRef.current;

      if (count < 2 || nextIndex === current) {
        return;
      }

      activeRef.current = nextIndex;
      setOutgoing((previous) => [
        ...previous.filter((index) => index !== nextIndex && index !== current),
        current,
      ]);
      setActive(nextIndex);

      const timer = window.setTimeout(() => {
        setOutgoing((previous) => previous.filter((index) => index !== current));
      }, CROSSFADE_MS);

      timersRef.current.push(timer);
    },
    [count],
  );

  const advance = useCallback(
    (direction: -1 | 1) => {
      if (count < 2) {
        return;
      }

      const next = (activeRef.current + direction + count) % count;
      goTo(next);
    },
    [count, goTo],
  );

  useEffect(() => {
    if (count < 2 || paused || reduceMotion) {
      return;
    }

    const timer = window.setInterval(() => {
      advance(1);
    }, AUTO_ADVANCE_MS);

    return () => window.clearInterval(timer);
  }, [advance, count, paused, reduceMotion]);

  useEffect(() => {
    if (count < 2 || paused || reduceMotion) {
      return;
    }

    const nextIndex = (active + 1) % count;
    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: number | null = null;

    const triggerPreload = () => {
      if (!cancelled) {
        setPreloadIndex(nextIndex);
      }
    };

    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(triggerPreload, {
        timeout: Math.max(0, AUTO_ADVANCE_MS - 1000),
      });
    } else {
      timeoutId = window.setTimeout(
        triggerPreload,
        Math.max(0, AUTO_ADVANCE_MS - 1000),
      );
    }

    return () => {
      cancelled = true;

      if (idleId !== null) {
        window.cancelIdleCallback?.(idleId);
      }

      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [active, count, paused, reduceMotion]);

  if (count === 0) {
    return null;
  }

  const activeIndex = active % count;
  const slide = items[activeIndex];
  const renderedIndexes = items
    .map((_, index) => index)
    .filter((index) => index === activeIndex || outgoing.includes(index));
  const preloadSlide =
    preloadIndex !== null &&
    preloadIndex !== activeIndex &&
    !outgoing.includes(preloadIndex) &&
    items[preloadIndex]
      ? items[preloadIndex]
      : null;

  return (
    <section
      className="zf-hero"
      aria-labelledby="hero-title"
      aria-roledescription={count > 1 ? "carousel" : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <Parallax className="zf-hero__media" amount={12}>
        {renderedIndexes.map((index) => {
          const item = items[index];
          const isActive = index === activeIndex;

          return (
            <div
              className={`zf-hero__slide${isActive ? " is-active" : ""}`}
              key={`${item.title}-${index}`}
              aria-hidden={!isActive}
            >
              <SmartImage
                src={item.image ?? undefined}
                alt=""
                sizes={HERO_IMAGE_SIZES}
                loading="eager"
                fetchPriority={index === 0 ? "high" : "auto"}
                tone={2}
                label="Hero"
                focalX={item.focalX}
                focalY={item.focalY}
              />
            </div>
          );
        })}
      </Parallax>
      {preloadSlide ? (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            overflow: "hidden",
            opacity: 0,
            pointerEvents: "none",
          }}
        >
          <SmartImage
            src={preloadSlide.image ?? undefined}
            alt=""
            sizes={HERO_IMAGE_SIZES}
            loading="eager"
            fetchPriority="low"
            tone={2}
            label="Hero"
            focalX={preloadSlide.focalX}
            focalY={preloadSlide.focalY}
          />
        </div>
      ) : null}
      <div className="zf-hero__overlay" aria-hidden="true" />

      <div className="zf-container zf-hero__inner">
        <div className="zf-hero__copy" aria-live={count > 1 ? "polite" : "off"}>
          <HeroCopy slide={slide} index={activeIndex} />
        </div>
      </div>

      {count > 1 ? (
        <div className="zf-hero__controls">
          <button
            type="button"
            className="zf-round-btn"
            aria-label="Previous slide"
            onClick={() => advance(-1)}
          >
            <ArrowLeftIcon aria-hidden="true" />
          </button>
          <div className="zf-hero__dots">
            {items.map((item, index) => (
              <button
                key={`dot-${item.title}-${index}`}
                type="button"
                className={`zf-hero__dot${index === activeIndex ? " is-active" : ""}`}
                aria-label={`Show slide ${index + 1}: ${item.title}`}
                aria-current={index === activeIndex}
                onClick={() => goTo(index)}
              />
            ))}
          </div>
          <button
            type="button"
            className="zf-round-btn"
            aria-label="Next slide"
            onClick={() => advance(1)}
          >
            <ArrowRightIcon aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <a className="zf-scroll-cue" href="#trust" aria-label="Scroll to explore">
        <span>Explore</span>
        <span className="zf-scroll-cue__line" aria-hidden="true" />
      </a>
    </section>
  );
}
