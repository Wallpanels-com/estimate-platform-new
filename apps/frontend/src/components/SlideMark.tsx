import { motion, useReducedMotion } from "motion/react";

/** The track stays mounted across language and estimate mode changes. */
export function SlideMark({ second }: { second: boolean }) {
  const reduce = useReducedMotion();
  return (
    <motion.i
      aria-hidden="true"
      className="studio-slide"
      initial={false}
      animate={{ x: second ? "100%" : "0%" }}
      transition={
        reduce
          ? { duration: 0 }
          : { type: "spring", stiffness: 550, damping: 42, mass: 0.8 }
      }
    />
  );
}
