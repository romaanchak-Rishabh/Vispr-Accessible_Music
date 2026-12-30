"use client";

import { useEffect, useRef } from "react";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type PanInfo,
} from "motion/react";
import { LiquidGlass } from "./ui/liquid-glass";
import "../liquid-glass.css";

type LiquidGlassDemoProps = {
  shape?: "circle" | "pill";
  scale?: number;
  aberration?: number;
  bevelDepth?: number;
  frost?: number;
  tint?: number;
};

export default function LiquidGlassDemo({
  shape = "circle",
  scale = 56,
  aberration = 22,
  bevelDepth = 40,
  frost = 0.16,
  tint = 0.08,
}: LiquidGlassDemoProps) {
  const constraintsRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const size = shape === "pill" ? { w: 320, h: 120 } : { w: 200, h: 200 };

  // Spring-driven stretch: drag speed widens the glass along the motion axis
  // and pinches the other, then the under-damped springs jiggle back to rest.
  const stretchX = useMotionValue(0);
  const stretchY = useMotionValue(0);
  const tilt = useMotionValue(0);
  const springX = useSpring(stretchX, { stiffness: 230, damping: 8.5, mass: 0.62 });
  const springY = useSpring(stretchY, { stiffness: 230, damping: 8.5, mass: 0.62 });
  const springTilt = useSpring(tilt, { stiffness: 190, damping: 7.5, mass: 0.6 });
  const restTimer = useRef<number | null>(null);
  const clearRestTimer = () => {
    if (restTimer.current !== null) {
      window.clearTimeout(restTimer.current);
      restTimer.current = null;
    }
  };
  useEffect(
    () => () => {
      if (restTimer.current !== null) window.clearTimeout(restTimer.current);
    },
    [],
  );
  const scaleX = useTransform([springX, springY], (latest) => {
    const [x, y] = latest as [number, number];
    return 1 + x * 0.22 - y * 0.085;
  });
  const scaleY = useTransform([springX, springY], (latest) => {
    const [x, y] = latest as [number, number];
    return 1 + y * 0.22 - x * 0.085;
  });
  const rotate = useTransform(springTilt, [-1, 1], [-2.4, 2.4]);

  const handleDrag = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (reduceMotion) return;
    stretchX.set(Math.min(1, Math.abs(info.velocity.x) / 650));
    stretchY.set(Math.min(1, Math.abs(info.velocity.y) / 650));
    tilt.set(Math.max(-1, Math.min(1, info.velocity.x / 700)));
    // If the pointer pauses while held, let the glass relax and wobble back.
    clearRestTimer();
    restTimer.current = window.setTimeout(() => {
      restTimer.current = null;
      stretchX.set(0);
      stretchY.set(0);
      tilt.set(0);
    }, 140);
  };

  const handleDragEnd = () => {
    clearRestTimer();
    stretchX.set(0);
    stretchY.set(0);
    tilt.set(0);
  };

  return (
    <div
      ref={constraintsRef}
      className="relative h-[36rem] w-full overflow-hidden bg-neutral-900"
    >
      <img
        src="https://assets.aceternity.com/screenshots/colourful-office.webp"
        alt=""
        className="absolute inset-0 size-full object-cover"
        draggable={false}
      />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-8 text-center select-none">
        <p className="text-6xl leading-[0.95] font-bold tracking-tighter text-white md:text-8xl">
          Bend the
          <br />
          light.
        </p>
        <div className="mt-8 grid w-full max-w-md grid-cols-12 gap-1.5">
          {Array.from({ length: 48 }).map((_, i) => (
            <span key={i} className="h-1.5 rounded-full bg-white/80" />
          ))}
        </div>
      </div>

      <motion.div
        drag
        dragConstraints={constraintsRef}
        dragElastic={0.14}
        dragTransition={{ bounceStiffness: 260, bounceDamping: 13 }}
        whileDrag={reduceMotion ? undefined : { scale: 1.035 }}
        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
        transition={{ type: "spring", stiffness: 360, damping: 17, mass: 0.7 }}
        onDrag={handleDrag}
        onDragEnd={handleDragEnd}
        className="absolute top-1/2 left-1/2 cursor-grab touch-none active:cursor-grabbing"
        style={{
          width: size.w,
          height: size.h,
          marginLeft: -size.w / 2,
          marginTop: -size.h / 2,
        }}
      >
        <motion.div
          className="size-full"
          style={{
            scaleX: reduceMotion ? 1 : scaleX,
            scaleY: reduceMotion ? 1 : scaleY,
            rotate: reduceMotion ? 0 : rotate,
            willChange: "transform",
          }}
        >
          <LiquidGlass
            radius={size.h / 2}
            scale={scale}
            aberration={aberration}
            bevelDepth={bevelDepth}
            frost={frost}
            tint={tint}
            className="size-full shadow-[0_12px_40px_rgb(0_0_0/0.25),inset_0_1px_0_rgb(255_255_255/0.5)]"
          />
        </motion.div>
      </motion.div>
    </div>
  );
}
