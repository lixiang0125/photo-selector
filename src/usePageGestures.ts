import { useLayoutEffect, useRef, useState } from "react";

import { flushSync } from "react-dom";

export type Axis = "X" | "Y";

export function slideGrid(
  grid: HTMLDivElement | null,
  direction: number,
  axis: Axis,
  atEdge: boolean,
) {
  const track = grid?.firstElementChild;
  const sheet = track?.firstElementChild;
  if (!track || !sheet) return;
  track.querySelector(".outgoing")?.remove();
  sheet.getAnimations().forEach((animation) => animation.cancel());
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  if (atEdge) return bounce(sheet, direction, axis);

  // Retain the visible thumbnails while React replaces the contents of the live sheet.
  const previous = sheet.cloneNode(true) as HTMLElement;
  previous.inert = true;
  previous.classList.add("outgoing");
  track.append(previous);
  slide(sheet, previous, direction, axis, () => previous.remove());
}

export function bounce(sheet: Element, direction: number, axis: Axis) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  sheet.getAnimations().forEach((a) => a.cancel());
  const shift = (px: number) => ({
    transform: `translate${axis}(${-direction * px}px)`,
  });
  sheet.animate(
    [
      { ...shift(0), easing: "ease-out" },
      { ...shift(26), offset: 0.32, easing: "cubic-bezier(.35,0,.2,1.2)" },
      shift(0),
    ],
    { duration: 270 },
  );
}

export function slide(
  sheet: Element,
  previous: Element,
  direction: number,
  axis: Axis,
  finish: () => void,
) {
  const offset = (n: number) => ({
    transform: `translate${axis}(${n * 100}%)`,
  });
  const timing = { duration: 190, easing: "cubic-bezier(.22,.72,.25,1)" };
  sheet.animate([offset(direction), offset(0)], timing);
  const exit = previous.animate([offset(0), offset(-direction)], {
    ...timing,
    fill: "forwards",
  });
  exit.onfinish = finish;
  return () => {
    exit.onfinish = null;
    exit.cancel();
    sheet.getAnimations().forEach((a) => a.cancel());
  };
}

let phase = "wheel";
window.addEventListener("scroll-phase", (event) => {
  phase = (event as CustomEvent<string>).detail;
});
const idleMs = 65;
const threshold = 48;
type Preview = { axis: Axis; direction: number };

export function usePageGestures(
  active: boolean,
  index: number,
  count: number,
  turn: (direction: number) => void,
  horizontalOnly = false,
) {
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const reset = useRef<() => void>(() => {});
  useLayoutEffect(() => reset.current(), [index, count]);
  const latest = useRef({ index, count, turn });
  useLayoutEffect(() => {
    latest.current = { index, count, turn };
  });

  useLayoutEffect(() => {
    const surface = ref.current;
    if (
      !active ||
      !surface ||
      !(surface.firstElementChild instanceof HTMLElement)
    )
      return;
    const track = surface.firstElementChild;
    let axis: Axis = "X",
      distance = 0,
      side = 0;
    let settle: Animation | undefined;
    let pending = 0;
    let timer: number | undefined;
    let scrolling = false;

    function nativePhase() {
      window.clearTimeout(timer);
      if (scrolling && phase !== "contact") release(phase === "cancel");
    }
    let start: { id: number; x: number; y: number; axis?: Axis } | undefined;
    let suppressClick = false;
    const transform = (value: number) => `translate${axis}(${-value}px)`;
    const length = () =>
      axis === "X" ? track.clientWidth : track.clientHeight;

    function follow(value: number) {
      distance = Math.max(-length(), Math.min(length(), value));
      const direction = Math.sign(distance);
      if (direction !== side) {
        side = direction;
        const target = latest.current.index + side;
        setPreview(
          side && target >= 0 && target < latest.current.count
            ? { axis, direction }
            : undefined,
        );
      }
      track.style.transform = transform(distance);
    }

    // Complete a pending turn before accepting a new gesture, even mid-animation.
    function finish() {
      const direction = pending;
      pending = 0;
      if (settle) {
        settle.onfinish = null;
        settle.cancel();
      }
      settle = undefined;
      track.style.transform = "";
      distance = side = 0;
      flushSync(() => {
        setPreview(undefined);
        if (direction) latest.current.turn(direction);
      });
    }
    function release(cancel = false) {
      window.clearTimeout(timer);
      scrolling = false;
      timer = undefined;
      const target = latest.current.index + side;
      pending =
        !cancel &&
        Math.abs(distance) >= threshold &&
        target >= 0 &&
        target < latest.current.count
          ? side
          : 0;
      const end = pending * length();
      if (
        distance === end ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        finish();
        return;
      }
      settle = track.animate(
        [{ transform: transform(distance) }, { transform: transform(end) }],
        {
          duration: pending
            ? Math.max(80, (190 * Math.abs(end - distance)) / length())
            : 230,
          easing: pending
            ? "cubic-bezier(.22,.72,.25,1)"
            : "cubic-bezier(.3,0,.2,1.12)",
          fill: "forwards",
        },
      );
      settle.onfinish = finish;
    }
    let peak = 0,
      previous = 0;
    function wheel(e: WheelEvent) {
      if (start || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (phase === "end" || phase === "cancel") return;
      const nextAxis = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? "X" : "Y";
      if (horizontalOnly && nextAxis === "Y") return;
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? threshold : 1;
      const amount = (nextAxis === "X" ? e.deltaX : e.deltaY) * unit;
      if (!amount) return;
      const speed = Math.abs(amount);
      // A new flick may start before momentum events have stopped.
      const renewed =
        previous < peak * 0.55 && speed >= Math.max(6, previous * 1.6);
      if (phase === "wheel" && scrolling && renewed && amount * distance > 0)
        release();
      if (settle) finish();
      if (!scrolling) {
        scrolling = true;
        axis = nextAxis;
        peak = 0;
      }
      if (nextAxis !== axis) return;
      previous = speed;
      peak = Math.max(peak, speed);
      follow(distance + amount);
      window.clearTimeout(timer);
      if (phase === "wheel") timer = window.setTimeout(() => release(), idleMs);
    }
    function down(e: PointerEvent) {
      if (!e.isPrimary) {
        cancel();
        return;
      }
      if (e.button !== 0) return;
      if (scrolling) release();
      if (settle) finish();
      suppressClick = false;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (e.target instanceof Element && e.isTrusted) {
        const target = e.target.isConnected ? e.target : track;
        target.setPointerCapture(e.pointerId);
      }
    }
    function move(e: PointerEvent) {
      if (!start || start.id !== e.pointerId) return;
      const dx = start.x - e.clientX,
        dy = start.y - e.clientY;
      if (!start.axis) {
        if (Math.hypot(dx, dy) <= 4) return;
        suppressClick = true;
        start.axis = Math.abs(dx) > Math.abs(dy) ? "X" : "Y";
      }
      if (horizontalOnly && start.axis === "Y") return;
      axis = start.axis;
      follow(axis === "X" ? dx : dy);
    }
    function up(e: PointerEvent) {
      if (!start || start.id !== e.pointerId) return;
      move(e);
      start = undefined;
      if (suppressClick) release();
    }
    function cancel() {
      if (!start) return;
      start = undefined;
      suppressClick = true;
      release(true);
    }
    function click(e: MouseEvent) {
      if (suppressClick && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
      }
      suppressClick = false;
    }
    window.addEventListener("scroll-phase", nativePhase);
    surface.addEventListener("wheel", wheel, { passive: false });
    surface.addEventListener("pointerdown", down);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerup", up);
    surface.addEventListener("pointercancel", cancel);
    surface.addEventListener("click", click, true);
    reset.current = () => {
      start = undefined;
      scrolling = false;
      pending = distance = side = 0;
      window.clearTimeout(timer);
      if (settle) {
        settle.onfinish = null;
        settle.cancel();
      }
      settle = undefined;
      track.style.transform = "";
      setPreview(undefined);
    };
    return () => {
      reset.current();
      reset.current = () => {};
      window.removeEventListener("scroll-phase", nativePhase);
      surface.removeEventListener("wheel", wheel);
      surface.removeEventListener("pointerdown", down);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerup", up);
      surface.removeEventListener("pointercancel", cancel);
      surface.removeEventListener("click", click, true);
    };
  }, [active, horizontalOnly]);
  return { ref, preview };
}
