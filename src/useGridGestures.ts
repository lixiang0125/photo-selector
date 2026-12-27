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

  if (atEdge) {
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
    return;
  }

  // Retain the visible thumbnails while React replaces the contents of the live sheet.
  const previous = sheet.cloneNode(true) as HTMLElement;
  previous.inert = true;
  previous.classList.add("outgoing");
  grid.append(previous);
  const offset = (n: number) => ({
    transform: `translate${axis}(${n * 100}%)`,
  });
  const timing = { duration: 190, easing: "cubic-bezier(.22,.72,.25,1)" };
  sheet.animate([offset(direction), offset(0)], timing);
  const exit = previous.animate([offset(0), offset(-direction)], timing);
  exit.onfinish = exit.oncancel = () => previous.remove();
}

const idleMs = 160;
const threshold = 48;

export function useGridGestures(
  active: boolean,
  turn: (direction: number, axis: Axis) => void,
) {
  const ref = useRef<HTMLDivElement>(null);
  const onTurn = useRef(turn);
  useLayoutEffect(() => {
    onTurn.current = turn;
  }, [turn]);

  useLayoutEffect(() => {
    const grid = ref.current;
    if (!active || !grid) return;
    let last = -Infinity,
      distance = 0,
      direction = 0,
      locked = false;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const delta = horizontal ? e.deltaX : e.deltaY;
      if (!delta) return;
      // A trackpad emits a sequence of decaying deltas after fingers lift.
      // Keep the latch across page renders and release on idle or a deliberate reversal.
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? threshold : 1;
      const amount = delta * unit;
      if (e.timeStamp - last > idleMs) {
        locked = false;
        distance = 0;
      }
      last = e.timeStamp;
      if (locked) {
        if (Math.sign(amount) === direction || Math.abs(amount) < 8) return;
        locked = false;
        distance = 0;
      }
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
      if (Math.abs(delta) >= threshold)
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
    grid.addEventListener("wheel", wheel, { passive: false });
    grid.addEventListener("pointerdown", down);
    grid.addEventListener("pointermove", move);
    grid.addEventListener("pointerup", up);
    grid.addEventListener("pointercancel", cancel);
    grid.addEventListener("click", click, true);
    return () => {
      grid.removeEventListener("wheel", wheel);
      grid.removeEventListener("pointerdown", down);
      grid.removeEventListener("pointermove", move);
      grid.removeEventListener("pointerup", up);
      grid.removeEventListener("pointercancel", cancel);
      grid.removeEventListener("click", click, true);
    };
  }, [active]);
  return ref;
}
