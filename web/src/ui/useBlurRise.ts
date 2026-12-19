import { useReducedMotion } from 'motion/react'

// MotionConfig removes transforms, but not filters. Explicitly disable both here.
export function useBlurRise() {
  const reduce = useReducedMotion()
  return {
    initial: reduce ? false as const : { opacity: 0, y: 12, filter: 'blur(8px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    exit: { opacity: 0 },
    transition: { duration: reduce ? 0 : 0.5, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
  }
}
