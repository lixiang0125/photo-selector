import { useLayoutEffect, useRef } from "react";

export type Axis = "X" | "Y";

export function slideGrid(
  grid: HTMLDivElement | null,
  direction: number,
  axis: Axis,
  atEdge: boolean,
) {
  const sheet = grid?.firstElementChild;
  if (!grid || !sheet) return;
  grid.querySelector(".outgoing")?.remove();
  sheet.getAnimations().forEach((animation) => animation.cancel());
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  if (atEdge) return bounce(sheet, direction, axis);

  // Retain the visible thumbnails while React replaces the contents of the live sheet.
  const previous = sheet.cloneNode(true) as HTMLElement;
  previous.inert = true;
  previous.classList.add("outgoing");
  grid.append(previous);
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

const idleMs = 65;
const threshold = 48;

export function usePageGestures(
  active: boolean,
  turn: (direction: number, axis: Axis) => void,
  horizontalOnly = false,
) {
  const ref = useRef<HTMLDivElement>(null);
  const onTurn = useRef(turn);
  useLayoutEffect(() => {
    onTurn.current = turn;
  }, [turn]);

  useLayoutEffect(() => {
    const surface = ref.current;
    if (!active || !surface) return;
    let last = -Infinity,
      distance = 0,
      direction = 0,
      peak = 0,
      previous = 0,
      locked = false;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const delta = horizontal ? e.deltaX : e.deltaY;
      if (!delta) return;
      if (horizontalOnly && !horizontal) return;
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? threshold : 1;
      const amount = delta * unit;
      const speed = Math.abs(amount);
      // Two flicks may overlap: a fresh acceleration after a clear decay
      // restarts accumulation even when momentum events never stopped.
      const renewed =
        previous < peak * 0.55 && speed >= Math.max(6, previous * 1.6);
      const reversed = Math.sign(amount) !== direction && speed >= 8;
      if (e.timeStamp - last > idleMs || (locked && (renewed || reversed))) {
        locked = false;
        distance = peak = 0;
      }
      last = e.timeStamp;
      peak = Math.max(peak, speed);
      previous = speed;
      if (locked) return;
      if (distance * amount < 0) distance = 0;
      distance += amount;
      if (Math.abs(distance) < threshold) return;
      direction = Math.sign(distance);
      locked = true;
      onTurn.current(direction, horizontal ? "X" : "Y");
    }

    let start: { id: number; x: number; y: number } | undefined;
    let suppressClick = false;
    function down(e: PointerEvent) {
      if (!e.isPrimary) {
        start = undefined;
        suppressClick = true;
        return;
      }
      suppressClick = false;
      if (e.button !== 0) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      const target = e.target as Element;
      if (
        target instanceof Element &&
        target.hasPointerCapture(e.pointerId) === false &&
        e.isTrusted
      )
        target.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (
        start?.id === e.pointerId &&
        Math.hypot(start.x - e.clientX, start.y - e.clientY) > 10
      )
        suppressClick = true;
    }
    function up(e: PointerEvent) {
      if (!start || start.id !== e.pointerId) return;
      move(e);
      const dx = start.x - e.clientX,
        dy = start.y - e.clientY;
      start = undefined;
      const horizontal = Math.abs(dx) > Math.abs(dy);
      const delta = horizontal ? dx : dy;
      if ((!horizontalOnly || horizontal) && Math.abs(delta) >= threshold)
        onTurn.current(Math.sign(delta), horizontal ? "X" : "Y");
    }
    function cancel() {
      start = undefined;
      suppressClick = true;
    }
    function click(e: MouseEvent) {
      if (suppressClick && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
      }
      suppressClick = false;
    }
    surface.addEventListener("wheel", wheel, { passive: false });
    surface.addEventListener("pointerdown", down);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerup", up);
    surface.addEventListener("pointercancel", cancel);
    surface.addEventListener("click", click, true);
    return () => {
      surface.removeEventListener("wheel", wheel);
      surface.removeEventListener("pointerdown", down);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerup", up);
      surface.removeEventListener("pointercancel", cancel);
      surface.removeEventListener("click", click, true);
    };
  }, [active, horizontalOnly]);
  return ref;
}
