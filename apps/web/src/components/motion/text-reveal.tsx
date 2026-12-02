"use client";

import { motion, type Variants } from "motion/react";

const easing = [0.22, 1, 0.36, 1] as const;

const container: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.045, delayChildren: 0.08 },
  },
};

const wordVariants: Variants = {
  hidden: { y: "112%", opacity: 0.001 },
  visible: {
    y: "0%",
    opacity: 1,
    transition: { duration: 0.8, ease: easing },
  },
};

/**
 * Decorative animated text. The visible words are hidden from assistive
 * technology; the surrounding heading/paragraph must carry the single
 * accessible copy via `aria-label` or a visible equivalent, otherwise the
 * text is announced twice (sr-only clone + animated words).
 */
export function TextReveal({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const words = text.split(/\s+/).filter(Boolean);

  return (
    <motion.span
      className={className}
      aria-hidden="true"
      data-text-reveal=""
      variants={container}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, margin: "-10%" }}
    >
      {words.map((word, index) => (
        <span key={`${word}-${index}`}>
          <span className="zf-text-reveal__word">
            <motion.span variants={wordVariants}>{word}</motion.span>
          </span>
          {index < words.length - 1 ? " " : null}
        </span>
      ))}
    </motion.span>
  );
}
