"use client";

import type Lenis from "lenis";
import { useEffect } from "react";

let activeLenis: Lenis | null = null;

export function pauseSmoothScroll() {
  activeLenis?.stop();
}

export function resumeSmoothScroll() {
  activeLenis?.start();
}

function easeOutExpo(t: number) {
  return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

export function SmoothScroll() {
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    const touchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;

    if (reduceMotion || coarsePointer || touchDevice) {
      return;
    }

    let cancelled = false;
    let cleanup: (() => void) | null = null;
    let idleId: number | null = null;
    let timeoutId: number | null = null;
    let firstFrame = 0;
    let secondFrame = 0;

    const startLenis = () => {
      if (cancelled) {
        return;
      }

      void import("lenis").then(({ default: LenisConstructor }) => {
        if (cancelled) {
          return;
        }

        const lenis = new LenisConstructor({
          duration: 1.1,
          easing: easeOutExpo,
          smoothWheel: true,
          anchors: true,
          autoRaf: false,
          respectReducedMotion: true,
        });

        activeLenis = lenis;
        let frameId = 0;

        function frame(time: number) {
          lenis.raf(time);
          frameId = window.requestAnimationFrame(frame);
        }

        frameId = window.requestAnimationFrame(frame);

        cleanup = () => {
          if (activeLenis === lenis) {
            activeLenis = null;
          }
          window.cancelAnimationFrame(frameId);
          lenis.destroy();
        };
      });
    };

    firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        if (cancelled) {
          return;
        }

        if (typeof window.requestIdleCallback === "function") {
          idleId = window.requestIdleCallback(startLenis, { timeout: 1500 });
        } else {
          timeoutId = window.setTimeout(startLenis, 150);
        }
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);

      if (idleId !== null) {
        window.cancelIdleCallback?.(idleId);
      }

      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }

      cleanup?.();
    };
  }, []);

  return null;
}
