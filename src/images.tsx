import { t } from "./i18n";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
export type Photo = {
  id: string;
  name: string;
  paired: boolean;
  conflict: boolean;
  bytes: number;
};
export type Album = {
  root: string;
  photos: Photo[];
  recursive: boolean;
  orphan: number;
  errors: string[];
};

export function url(id: string, size: number, cache: boolean) {
  return convertFileSrc(id, "photo") + "/" + size + (cache ? "" : "?nocache");
}

type Job = { img: HTMLImageElement; ready: Promise<void> };
const memory = new Map<string, Job>();
let queue: string[] = [],
  active = 0;
const waiting = new Map<string, () => void>();
function pump() {
  while (active < 4 && queue.length) {
    const src = queue.shift()!;
    if (memory.has(src)) continue;
    active++;
    const img = new Image();
    img.decoding = "async";
    img.draggable = false;
    const ready = new Promise<void>((resolve) => {
      img.onload = img.onerror = async () => {
        if (img.naturalWidth) await img.decode().catch(() => {});
        resolve();
        active--;
        pump();
      };
    });
    memory.set(src, { img, ready });
    img.src = src;
    waiting.get(src)?.();
    waiting.delete(src);
  }
}

// Replace pending work whenever the user changes direction. In-flight JPEGs finish normally.
export function schedule(
  list: (Photo | null)[],
  page: number,
  size: number,
  cache: boolean,
  direction: number,
) {
  const next = [0, direction, -direction, 2 * direction].flatMap((offset) => {
    const start = (page + offset) * 9;
    return start < 0
      ? []
      : list
          .slice(start, start + 9)
          .flatMap((p) => (p ? [url(p.id, size, cache)] : []));
  });
  const keep = new Set(next);
  for (const key of memory.keys()) if (!keep.has(key)) memory.delete(key);
  queue = next;
  pump();
}

export function Thumbnail({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [bad, setBad] = useState("");
  useLayoutEffect(() => {
    let live = true;
    const mount = () => {
      const job = memory.get(src)!;
      job.ready.then(() => {
        if (!live) return;
        if (job.img.naturalWidth) ref.current?.replaceChildren(job.img);
        else setBad(src);
      });
    };
    if (memory.has(src)) mount();
    else waiting.set(src, mount);
    return () => {
      live = false;
      waiting.delete(src);
      ref.current?.replaceChildren();
    };
  }, [src]);
  return (
    <>
      <div className="frame" ref={ref} />
      {bad === src && <span>{t("previewError")}</span>}
    </>
  );
}
