import { LightFilter, LightControls, type Light } from "./PreviewLight";
import ExifPanel from "./ExifPanel";
import { t } from "./i18n";
import { slide, usePageGestures } from "./usePageGestures";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Maximize,
  Sun,
  ZoomIn,
  X,
} from "lucide-react";
import { Photo, url } from "./images";

export default function Viewer({
  photo,
  index,
  photos,
  thumbnail,
  active,
  close,
  step,
  marked,
  toggle,
  atEnd,
  atStart,
  showExif,
  toggleExif,
  toolbar,
}: {
  toolbar?: React.ReactNode;
  photo: Photo;
  index: number;
  photos: Photo[];
  thumbnail: (photo: Photo) => string;
  active: boolean;
  close: () => void;
  step: (n: number) => void;
  marked?: boolean;
  toggle?: () => void;
  atEnd: boolean;
  atStart: boolean;
  showExif: boolean;
  toggleExif: () => void;
}) {
  const [lightOpen, setLightOpen] = useState(false);
  const [adjustments, setAdjustments] = useState(
    () => new Map<string, Light>(),
  );
  const light = adjustments.get(photo.id);
  function adjust(value: Light) {
    const next = new Map(adjustments);
    if (value.exposure || value.shadows) next.set(photo.id, value);
    else next.delete(photo.id);
    setAdjustments(next);
  }
  const [zoom, setZoom] = useState(false);
  const [bad, setBad] = useState(false);
  const [dimensions, setDimensions] = useState<[number, number]>();
  const loaded = !!dimensions;
  const pane = useRef<HTMLDivElement>(null);
  const drag = useRef<number[]>([]);
  const outgoing = useRef<HTMLDivElement>(null);
  const swipedTo = useRef<Photo | undefined>(undefined);
  const [frame, setFrame] = useState<{
    photo: Photo;
    previous?: { photo: Photo; dimensions: [number, number] };
    direction: number;
  }>({ photo, direction: 0 });
  if (frame.photo !== photo) {
    // Deletion can renumber the list or remove the outgoing image entirely.
    const previousIndex = photos.indexOf(frame.photo);
    const returning = frame.previous?.photo === photo;
    setFrame({
      photo,
      previous:
        previousIndex < 0 || swipedTo.current === photo
          ? undefined
          : dimensions
            ? { photo: frame.photo, dimensions }
            : returning
              ? undefined
              : frame.previous,
      direction: Math.sign(index - previousIndex),
    });
    setDimensions(returning ? frame.previous?.dimensions : undefined);
    setBad(false);
    setZoom(false);
  }

  const { ref: stage, preview } = usePageGestures(
    active && !zoom,
    index,
    photos.length,
    (n) => {
      swipedTo.current = photos[index + n];
      step(n);
    },
    true,
  );
  useLayoutEffect(() => {
    swipedTo.current = undefined;
  }, [photo]);
  const neighbor = preview && photos[index + preview.direction];

  const previousLight =
    frame.previous && adjustments.get(frame.previous.photo.id);
  const neighborLight = neighbor && adjustments.get(neighbor.id);

  // Give each adjustment a fresh filter URL so WebKit repaints even when
  // a second filter primitive is added while the photo stays stationary.
  const lightId = (slot: string, value: Light) =>
    `light-${slot}-${Math.round(value.exposure * 10)}-${value.shadows}`;
  const filter = (slot: string, value?: Light) =>
    value ? `url(#${lightId(slot, value)})` : undefined;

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
          aria-expanded={lightOpen}
          aria-controls={lightOpen ? "preview-light" : undefined}
          className={light || lightOpen ? "lit" : ""}
          title={t("lightAdjust")}
          onClick={() => setLightOpen(!lightOpen)}
        >
          <Sun />
          {t("lightAdjust")}
        </button>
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
        {toolbar}
        {toggle && (
          <button
            className={marked ? "danger" : "plain"}
            disabled={photo.conflict}
            onClick={toggle}
          >
            {marked ? t("unmark") : t("mark")} <kbd>{t("key3")}</kbd>
          </button>
        )}
      </header>
      <div className="stage" ref={stage}>
        <div className="track">
          <div
            key={photo.id}
            className={"pane " + (zoom ? "zoom" : "")}
            ref={pane}
            style={{ filter: filter("current", light) }}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              drag.current = [e.clientX, e.clientY];
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (
                Math.hypot(
                  e.clientX - drag.current[0],
                  e.clientY - drag.current[1],
                ) > 4
              )
                drag.current[2] = 1;
              if (zoom && e.buttons === 1)
                e.currentTarget.scrollBy(-e.movementX, -e.movementY);
            }}
            onPointerUp={(e) => {
              if (
                !e.isPrimary ||
                e.button !== 0 ||
                !loaded ||
                drag.current[2] ||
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
            {!loaded && !bad && (
              <>
                <img
                  className="fallback"
                  src={thumbnail(photo)}
                  alt=""
                  draggable={false}
                />
                <span className="loading">{t("loading")}</span>
              </>
            )}
          </div>
          {frame.previous && (
            <div
              key={frame.previous.photo.id}
              className="previous-photo"
              ref={outgoing}
              style={{
                filter: filter("previous", previousLight),
              }}
              inert
            >
              <img
                src={url(frame.previous.photo.id, 0, false)}
                draggable={false}
                alt=""
              />
            </div>
          )}
          {neighbor && (
            <div
              className="neighbor"
              inert
              style={{
                transform: `translateX(${preview.direction * 100}%)`,
                filter: filter("neighbor", neighborLight),
              }}
            >
              <img src={thumbnail(neighbor)} alt="" draggable={false} />
            </div>
          )}
        </div>
      </div>
      <svg className="lightFilters" aria-hidden="true">
        <defs>
          {light && (
            <LightFilter id={lightId("current", light)} light={light} />
          )}
          {previousLight && (
            <LightFilter
              id={lightId("previous", previousLight)}
              light={previousLight}
            />
          )}
          {neighborLight && (
            <LightFilter
              id={lightId("neighbor", neighborLight)}
              light={neighborLight}
            />
          )}
        </defs>
      </svg>
      {lightOpen && <LightControls light={light} change={adjust} />}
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
