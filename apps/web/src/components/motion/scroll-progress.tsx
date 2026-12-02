"use client";

import { useEffect } from "react";
import { motion, useScroll, useSpring } from "motion/react";
import { usePrefersReducedMotion } from "./use-prefers-reduced-motion";

export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const reduceMotion = usePrefersReducedMotion();
  const spring = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 30,
    mass: 0.18,
  });

  useEffect(() => {
    (window as Window & { __zfMotionReady?: boolean }).__zfMotionReady = true;
  }, []);

  return (
    <motion.div
      aria-hidden="true"
      className="zf-progress"
      style={{ scaleX: reduceMotion ? scrollYProgress : spring }}
    />
  );
}
