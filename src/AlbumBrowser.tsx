import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Check,
  Eye,
  ListChecks,
  ChevronRight,
  Folder,
  RefreshCw,
  Share,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { t } from "./i18n";
import { Album, url } from "./images";
import Viewer from "./Viewer";

export type BrowserOptions = {
  cache: boolean;
  showExif: boolean;
  toggleExif: () => void;
  load: (path: string) => void;
};

type Contents = Album & { folders: string[] };
// The native preview service retains one browsed album. Keep scans in navigation order.
let pending = Promise.resolve();

export default function AlbumBrowser({
  relative,
  rootName,
  navigate,
  load,
  cache,
  showExif,
  toggleExif,
}: BrowserOptions & {
  relative: string;
  rootName: string;
  navigate: (path: string | null) => void;
}) {
  const [album, setAlbum] = useState<Contents>();
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [index, setIndex] = useState<number>();
  const [selection, setSelection] = useState<Set<number> | null>(null);
  const selectedIds = useMemo(
    () =>
      selection && album
        ? album.photos.filter((_, i) => selection.has(i)).map((p) => p.id)
        : [],
    [album, selection],
  );
  const lastPreview = useRef<number | undefined>(undefined);
  const checked = index !== undefined && !!selection?.has(index);
  const anchor = useRef<number | undefined>(undefined);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    top.current?.parentElement?.scrollTo(0, 0);
    setAlbum(undefined);
    setError("");
    pending = pending.then(async () => {
      if (!live) return;
      try {
        const result = await invoke<Contents>("browse_album", { relative });
        if (live) setAlbum(result);
      } catch (e) {
        if (live) setError(String(e));
      }
    });
    return () => {
      live = false;
    };
  }, [relative, revision]);
  const parts = relative.split("/");
  const count = album?.photos.length ?? 0;
  function closePreview() {
    lastPreview.current = index;
    setIndex(undefined);
    if (!selection?.size) cancelSelection();
  }
  function cancelSelection() {
    lastPreview.current = undefined;
    anchor.current = undefined;
    setSelection(null);
  }
  function selectAll() {
    setSelection(new Set(Array.from({ length: count }, (_, i) => i)));
  }
  function togglePhoto(i: number, range = false) {
    const next = new Set(selection);
    if (range && anchor.current !== undefined) {
      for (
        let j = Math.min(anchor.current, i);
        j <= Math.max(anchor.current, i);
        j++
      )
        next.add(j);
    } else {
      if (next.has(i)) next.delete(i);
      else next.add(i);
      anchor.current = i;
    }
    lastPreview.current = i;
    setSelection(next);
  }
  useEffect(() => {
    if (!selection) return;
    function key(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        e.target instanceof HTMLInputElement
      )
        return;
      if (e.key === "Escape") cancelSelection();
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a")
        selectAll();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selection, count]);
  const step = (delta: number) =>
    setIndex((i) =>
      i === undefined ? i : Math.min(count - 1, Math.max(0, i + delta)),
    );
  return (
    <div className="albumBrowser" ref={top}>
      {selection && album ? (
        <div className="browseBar batchBar">
          <button onClick={cancelSelection}>{t("cancel")}</button>
          <strong aria-live="polite">
            {t("shareSelected", { count: selection.size })}
          </strong>
          <div className="grow" />
          <button onClick={() => setIndex(lastPreview.current ?? 0)}>
            <Eye />
            {t("previewAlbum")}
          </button>
          <button
            onClick={() => {
              if (selection.size === count) {
                anchor.current = undefined;
                setSelection(new Set());
              } else selectAll();
            }}
          >
            {t(selection.size === count ? "deselectPhotos" : "selectAllPhotos")}
          </button>
          <SharePhotos mode="album" ids={selectedIds} />
        </div>
      ) : (
        <div className="browseBar">
          <button title={t("backToLibrary")} onClick={() => navigate(null)}>
            <ArrowLeft />
          </button>
          <div className="albumPath">
            {[t("photoLibrary"), rootName, ...parts.slice(1)].map((name, i) => (
              <Fragment key={i}>
                {i > 0 && <ChevronRight />}
                {i === parts.length ? (
                  <strong>{name}</strong>
                ) : (
                  <button
                    onClick={() =>
                      navigate(i ? parts.slice(0, i).join("/") : null)
                    }
                  >
                    {name}
                  </button>
                )}
              </Fragment>
            ))}
          </div>
          {count > 0 && <small>{t("count", { count })}</small>}
          <button
            title={t("reloadAlbum")}
            disabled={!album && !error}
            onClick={() => refresh((v) => v + 1)}
          >
            <RefreshCw />
          </button>
          {album && count > 0 && (
            <>
              <button className="plain" onClick={() => setSelection(new Set())}>
                <ListChecks />
                {t("multiSelect")}
              </button>
              <button className="primary" onClick={() => load(album.root)}>
                {t("startSelection")}
              </button>
            </>
          )}
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !album ? (
        <p>{t("scan")}</p>
      ) : (
        <>
          {album.errors.length > 0 && <p role="alert">{album.errors[0]}</p>}
          {album.folders.length > 0 && (
            <div className="browseFolders">
              {album.folders.map((name) => (
                <button
                  key={name}
                  title={name}
                  disabled={!!selection}
                  onClick={() => navigate([...parts, name].join("/"))}
                >
                  <Folder />
                  <span>{name}</span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {!count && !album.folders.length && <p>{t("empty")}</p>}
          {!!album.orphan && <p>{t("orphanCount", { count: album.orphan })}</p>}
          <div className="browsePhotos">
            {album.photos.map((photo, i) => (
              <button
                key={photo.id}
                title={photo.name}
                aria-pressed={selection?.has(i)}
                onClick={(e) => {
                  if (selection || e.metaKey || e.ctrlKey || e.shiftKey)
                    togglePhoto(i, e.shiftKey);
                  else setIndex(i);
                }}
              >
                <img
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  src={url(photo.id, 640, cache)}
                  alt=""
                  onError={(e) => {
                    e.currentTarget.alt = t("previewError");
                  }}
                />
                {selection && (
                  <i className="photoCheck" aria-hidden="true">
                    {selection.has(i) && <Check />}
                  </i>
                )}
                <span>{photo.name}</span>
              </button>
            ))}
          </div>
          {index !== undefined && (
            <dialog
              className="collectionViewer"
              ref={openViewer}
              onCancel={closePreview}
              onKeyDown={(e) => {
                if (e.altKey || e.metaKey || e.ctrlKey) return;
                if (e.key === "ArrowRight") step(1);
                else if (e.key === "ArrowLeft") step(-1);
                else if (e.key === " ") closePreview();
                else if (e.key.toLowerCase() === "i" && !e.repeat) toggleExif();
                else return;
                e.preventDefault();
              }}
            >
              <Viewer
                toolbar={
                  <>
                    <button
                      className="previewPick"
                      aria-pressed={checked}
                      onClick={() => togglePhoto(index)}
                    >
                      <i className="photoCheck" aria-hidden="true">
                        {checked && <Check />}
                      </i>
                      {t(checked ? "photoChecked" : "checkPhoto")}
                    </button>
                    <SharePhotos
                      key={album.photos[index].id}
                      ids={
                        selectedIds.length
                          ? selectedIds
                          : [album.photos[index].id]
                      }
                      mode={selectedIds.length ? "previewBatch" : "single"}
                    />
                  </>
                }
                photo={album.photos[index]}
                index={index}
                photos={album.photos}
                thumbnail={(p) => url(p.id, 640, cache)}
                active
                close={closePreview}
                step={step}
                atStart={index === 0}
                atEnd={index === count - 1}
                showExif={showExif}
                toggleExif={toggleExif}
              />
            </dialog>
          )}
        </>
      )}
    </div>
  );
}
function openViewer(el: HTMLDialogElement | null) {
  if (!el) return;
  el.showModal();
  return () => el.close();
}

function SharePhotos({
  ids,
  mode = "single",
}: {
  ids: string[];
  mode?: "single" | "album" | "previewBatch";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 4000);
    return () => clearTimeout(timer);
  }, [error]);
  async function share(button: HTMLButtonElement) {
    const { left, top, width, height } = button.getBoundingClientRect();
    setBusy(true);
    setError("");
    try {
      await invoke("share_photos", {
        ids,
        anchor: [
          left / innerWidth,
          top / innerHeight,
          width / innerWidth,
          height / innerHeight,
        ],
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className={mode !== "single" ? "primary" : undefined}
        disabled={busy || !ids.length}
        title={t("shareOriginal")}
        onClick={(e) => void share(e.currentTarget)}
      >
        <Share />
        {mode === "previewBatch"
          ? t("shareChecked", { count: ids.length })
          : t("sharePhoto")}
      </button>
      {error && (
        <span role="alert" className="shareError">
          {error}
        </span>
      )}
    </>
  );
}
