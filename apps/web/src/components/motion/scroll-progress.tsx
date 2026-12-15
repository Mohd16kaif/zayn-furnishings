"use client";

import { useEffect, useRef } from "react";

const STIFFNESS = 140;
const DAMPING = 30;
const MASS = 0.18;

function clampProgress(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function ScrollProgress() {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (window as Window & { __zfMotionReady?: boolean }).__zfMotionReady = true;

    const bar = barRef.current;

    if (!bar) {
      return;
    }

    let target = 0;
    let current = 0;
    let velocity = 0;
    let frame = 0;
    let lastTime = 0;

    const readProgress = () => {
      const maxScroll =
        document.documentElement.scrollHeight - window.innerHeight;

      return maxScroll > 0 ? clampProgress(window.scrollY / maxScroll) : 0;
    };

    const render = () => {
      bar.style.transform = `scaleX(${clampProgress(current)})`;
    };

    const step = (now: number) => {
      const elapsed = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0;
      lastTime = now;
      const steps = Math.max(1, Math.ceil(elapsed / 0.004));
      const h = elapsed / steps;

      for (let i = 0; i < steps; i += 1) {
        const acceleration =
          (STIFFNESS * (target - current) - DAMPING * velocity) / MASS;
        velocity += acceleration * h;
        current += velocity * h;
      }

      render();

      if (
        Math.abs(target - current) > 0.0005 ||
        Math.abs(velocity) > 0.0005
      ) {
        frame = window.requestAnimationFrame(step);
      } else {
        current = target;
        velocity = 0;
        render();
        frame = 0;
      }
    };

    const onScroll = () => {
      target = readProgress();

      if (!frame) {
        lastTime = 0;
        frame = window.requestAnimationFrame(step);
      }
    };

    target = readProgress();
    current = target;
    render();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);

      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, []);

  return (
    <div
      ref={barRef}
      aria-hidden="true"
      className="zf-progress"
      style={{ transform: "scaleX(0)" }}
    />
  );
}
