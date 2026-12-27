import ExifPanel from "./ExifPanel";
import { t } from "./i18n";
import { bounce, slide, usePageGestures } from "./usePageGestures";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Maximize,
  ZoomIn,
  X,
} from "lucide-react";
import { Photo, url } from "./images";

export default function Viewer({
  photo,
  index,
  active,
  close,
  step,
  marked,
  toggle,
  atEnd,
  atStart,
  showExif,
  toggleExif,
}: {
  photo: Photo;
  index: number;
  active: boolean;
  close: () => void;
  step: (n: number) => void;
  marked: boolean;
  toggle: () => void;
  atEnd: boolean;
  atStart: boolean;
  showExif: boolean;
  toggleExif: () => void;
}) {
  const [zoom, setZoom] = useState(false);
  const [bad, setBad] = useState(false);
  const [dimensions, setDimensions] = useState<[number, number]>();
  const loaded = !!dimensions;
  const pane = useRef<HTMLDivElement>(null);
  const drag = useRef<number[]>([]);
  const outgoing = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<{
    photo: Photo;
    index: number;
    previous?: { photo: Photo; dimensions: [number, number] };
    direction: number;
  }>({ photo, index, direction: 0 });
  if (frame.photo !== photo) {
    const returning = frame.previous?.photo === photo;
    setFrame({
      photo,
      index,
      previous: dimensions
        ? { photo: frame.photo, dimensions }
        : returning
          ? undefined
          : frame.previous,
      direction: Math.sign(index - frame.index),
    });
    setDimensions(returning ? frame.previous?.dimensions : undefined);
    setBad(false);
    setZoom(false);
  }

  const stage = usePageGestures(
    active && !zoom,
    (n) => {
      if ((n < 0 ? atStart : atEnd) && stage.current) {
        bounce(stage.current, n, "X");
      } else step(n);
    },
    true,
  );

  // Keep the decoded image mounted until the next JPEG is ready.
  useLayoutEffect(() => {
    if (
      !frame.previous ||
      !pane.current ||
      !outgoing.current ||
      (!loaded && !bad)
    )
      return;
    const finish = () =>
      setFrame((current) =>
        current === frame ? { ...frame, previous: undefined } : current,
      );
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      bad ||
      zoom
    ) {
      finish();
      return;
    }
    return slide(pane.current, outgoing.current, frame.direction, "X", finish);
  }, [frame, loaded, bad, zoom]);

  function magnify(x = 0.5, y = 0.5) {
    setZoom(!zoom);
    requestAnimationFrame(() => {
      const el = pane.current!;
      if (el)
        el.scrollTo(
          x * el.scrollWidth - el.clientWidth / 2,
          y * el.scrollHeight - el.clientHeight / 2,
        );
    });
  }
  return (
    <div className="viewer">
      <header>
        <button onClick={close} title={t("viewerExit")}>
          <X />
        </button>
        <strong>{photo.name}</strong>
        <div className="grow" />
        <button
          aria-expanded={showExif}
          aria-controls={showExif ? "exif-details" : undefined}
          title={t(showExif ? "collapseExif" : "expandExif")}
          onClick={toggleExif}
          className={showExif ? "lit" : ""}
        >
          {t("exif")}
          {showExif ? <ChevronUp /> : <ChevronDown />}
        </button>
        <button onClick={() => magnify()} disabled={!loaded}>
          {zoom ? <Maximize /> : <ZoomIn />}
          {zoom ? t("fit") : t("actual")}
        </button>
        <button
          className={marked ? "danger" : "plain"}
          disabled={photo.conflict}
          onClick={toggle}
        >
          {marked ? t("unmark") : t("mark")} <kbd>{t("key3")}</kbd>
        </button>
      </header>
      <div className="stage" ref={stage}>
        <div
          key={photo.id}
          className={"pane " + (zoom ? "zoom" : "")}
          ref={pane}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            drag.current = [e.clientX, e.clientY];
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (zoom && e.buttons === 1)
              e.currentTarget.scrollBy(-e.movementX, -e.movementY);
          }}
          onPointerUp={(e) => {
            if (
              !e.isPrimary ||
              e.button !== 0 ||
              !loaded ||
              Math.hypot(
                e.clientX - drag.current[0],
                e.clientY - drag.current[1],
              ) > 4
            )
              return;
            const rect = e.currentTarget
              .querySelector("img")!
              .getBoundingClientRect();
            magnify(
              (e.clientX - rect.x) / rect.width,
              (e.clientY - rect.y) / rect.height,
            );
          }}
        >
          {bad ? (
            t("readError")
          ) : (
            <img
              src={url(photo.id, 0, false)}
              draggable={false}
              onLoad={(e) =>
                setDimensions([
                  e.currentTarget.naturalWidth,
                  e.currentTarget.naturalHeight,
                ])
              }
              onError={() => setBad(true)}
              alt={photo.name}
              style={
                zoom
                  ? {
                      width: "auto",
                      height: "auto",
                      zoom: 1 / devicePixelRatio,
                    }
                  : undefined
              }
            />
          )}
          {!loaded && !bad && <span className="loading">{t("loading")}</span>}
        </div>
        {frame.previous && (
          <div
            key={frame.previous.photo.id}
            className="previous-photo"
            ref={outgoing}
            inert
          >
            <img
              src={url(frame.previous.photo.id, 0, false)}
              draggable={false}
              alt=""
            />
          </div>
        )}
      </div>
      {showExif && (
        <ExifPanel
          key={photo.id}
          collapse={toggleExif}
          id={photo.id}
          dimensions={dimensions}
        />
      )}
      <button className="prev" disabled={atStart} onClick={() => step(-1)}>
        <ChevronLeft />
      </button>
      <button className="next" disabled={atEnd} onClick={() => step(1)}>
        <ChevronRight />
      </button>
    </div>
  );
}
