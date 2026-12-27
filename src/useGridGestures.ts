import { useLayoutEffect, useRef } from "react";

const idleMs = 160;
const threshold = 48;

export function useGridGestures(
  active: boolean,
  turn: (direction: number) => void,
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
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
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
      onTurn.current(direction);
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
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      if (Math.abs(delta) >= threshold) onTurn.current(Math.sign(delta));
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
