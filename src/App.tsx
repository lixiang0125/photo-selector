import { slideGrid, usePageGestures, type Axis } from "./usePageGestures";
import { currentLanguage, selectLanguage, locales, t, type Key } from "./i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Menu,
  PanelLeftClose,
  Images,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Check,
  Keyboard,
  Settings2,
  Maximize,
  Info,
  RefreshCw,
  X,
  Undo2,
  FolderInput,
  Clock3,
  TriangleAlert,
  Grid3X3,
  ScanEye,
  LoaderCircle,
} from "lucide-react";
import { Album, Photo, schedule, Thumbnail, url } from "./images";
import LibraryPanel, { libraryRequest } from "./LibraryPanel";
import Viewer from "./Viewer";
import "./App.css";

const win = getCurrentWindow();
const basename = (s: string) => s.split(/[\\/]/).pop();
const format = (n: number) =>
  n >= 1073741824
    ? t("unitGB", { size: (n / 1073741824).toFixed(2) })
    : t("unitMB", { size: (n / 1048576).toFixed(1) });
const shortcutIds = [
  "shortcutMark",
  "shortcutTurn",
  "shortcutView",
  "shortcutX",
  "shortcutSelect",
  "shortcutUndo",
  "shortcutOpen",
  "shortcutDelete",
  "shortcutEnd",
  "shortcutDisplay",
  "shortcutExit",
] as const;
type Panel =
  "help" | "settings" | "confirm" | "stats" | "recent" | "error" | null;
type Saved = { ids: string[]; anchor?: string; page: number };
const stored = JSON.parse(localStorage.getItem("options") || "{}");
const initialRecent: string[] = JSON.parse(
  localStorage.getItem("recent") || "[]",
);
const pageSize = 9;
function edge() {
  const w = ((innerWidth - 36) / 3) * devicePixelRatio;
  return w <= 640 ? 640 : w <= 960 ? 960 : 1248;
}
let write = Promise.resolve();
export default function App() {
  const [collection, setCollection] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  function navigate(next: boolean) {
    setCollection(next);
    setMenuOpen(false);
  }
  const [sharing, setSharing] = useState(false);
  const [language, setLanguage] = useState(currentLanguage);
  async function switchLanguage(value: string) {
    const next = value;
    try {
      await invoke("set_language", { language: next });
      selectLanguage(next);
      setLanguage(next);
      await libraryRequest({ action: "status" });
      setMessage("");
    } catch (e) {
      fail(e);
    }
  }
  const [album, setAlbum] = useState<Album>();
  const [recent, setRecent] = useState(initialRecent);
  const [opts, setOpts] = useState({
    info: true,
    exifExpanded: false,
    cache: true,
    recursive: false,
    ...stored,
  } as Record<string, boolean>);
  const [safe, setSafe] = useState(false);
  const [size, setSize] = useState(edge);
  const [marked, setMarked] = useState(new Set<string>());
  const [history, setHistory] = useState<Set<string>[]>([]);
  const [gone, setGone] = useState(new Set<string>());
  const [review, setReview] = useState<Photo[] | null>(null);
  const [page, setPage] = useState(0);
  const focus = useRef(0);
  const [view, setView] = useState<Photo>();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [drop, setDrop] = useState(false);
  const lock = useRef(false),
    previous = useRef(0);
  const modal = useRef<HTMLDialogElement>(null);
  const all = useMemo(
    () => album?.photos.filter((p) => !gone.has(p.id)) ?? [],
    [album, gone],
  );
  const slots = useMemo(
    () =>
      (review ?? album?.photos ?? []).map((p) => (gone.has(p.id) ? null : p)),
    [album, review, gone],
  );
  const pages = Math.max(1, Math.ceil(slots.length / pageSize));
  const current = slots.slice(page * 9, page * 9 + 9);
  const chosen = useMemo(
    () => all.filter((p) => marked.has(p.id)),
    [all, marked],
  );
  const bytes = chosen.reduce((n, p) => n + p.bytes, 0);
  const files = chosen.length + chosen.filter((p) => p.paired).length;
  const singles = useMemo(
    () => all.filter((p) => !p.paired && !p.conflict).length,
    [all],
  );
  const viewerList = useMemo(
    () => review?.filter((p) => !gone.has(p.id)) ?? all,
    [review, gone, all],
  );
  const at = view ? viewerList.indexOf(view) : -1;
  const fail = (e: unknown) => {
    setError(String(e));
    setPanel("error");
  };
  function option(key: string) {
    const next = { ...opts, [key]: !opts[key] };
    localStorage.setItem("options", JSON.stringify(next));
    setOpts(next);
  }
  async function load(path?: string, recursive = opts.recursive) {
    if (lock.current) return;
    lock.current = true;
    try {
      const root =
        path ??
        (await open({
          directory: true,
          multiple: false,
          title: t("importTitle"),
        }));
      if (!root) return;
      setBusy(t("scan"));
      setPanel(null);
      await write;
      const saved = await invoke<string | null>("session", { root });
      const data = await invoke<Album>("open_folder", { root, recursive });
      const state: Saved = saved ? JSON.parse(saved) : { ids: [], page: 0 };
      const ids = new Set(state.ids);
      const pos = data.photos.findIndex((p) => p.id === state.anchor);
      focus.current = 0;
      navigate(false);
      setAlbum(data);
      setMarked(
        new Set(
          data.photos
            .filter((p) => !p.conflict && ids.has(p.id))
            .map((p) => p.id),
        ),
      );
      setReview(null);
      setGone(new Set());
      setHistory([]);
      setView(undefined);
      focus.current = 0;
      setPage(
        pos >= 0
          ? Math.floor(pos / 9)
          : Math.max(
              0,
              Math.min(state.page, Math.ceil(data.photos.length / 9) - 1),
            ),
      );
      const list = [root, ...recent.filter((p) => p !== root)].slice(0, 6);
      setRecent(list);
      localStorage.setItem("recent", JSON.stringify(list));
      if (data.errors.length) setPanel("stats");
    } catch (e) {
      fail(e);
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  useEffect(() => {
    const resize = () => setSize(edge());
    window.addEventListener("resize", resize);
    const listener = win.onDragDropEvent(({ payload }) => {
      setDrop(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop" && !modal.current?.open)
        void load(payload.paths[0]);
    });
    return () => {
      window.removeEventListener("resize", resize);
      void listener.then((off) => off());
    };
  }, [recent, opts.recursive]);
  useEffect(() => {
    let live = true;
    void invoke("set_language", { language: currentLanguage() })
      .then(() => invoke<string | null>("startup_folder"))
      .then((path) => {
        if (live)
          void libraryRequest({ action: "status" })
            .then((data) => setSharing(!!data?.code))
            .catch(fail);
        const root = path || initialRecent[0];
        if (live && root) void load(root);
      })
      .catch(fail);
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!album) return;
    const data = JSON.stringify({
      page: review ? savedPage.current : page,
      ids: [...marked],
      anchor: album.photos
        .slice((review ? savedPage.current : page) * 9)
        .find((p) => !gone.has(p.id))?.id,
    });
    write = write
      .then(() => invoke<void>("session", { root: album.root, data }))
      .catch((e) => setMessage(t("saveError", { error: String(e) })));
  }, [album, page, marked, gone]);
  useLayoutEffect(() => {
    schedule(slots, page, size, opts.cache, page < previous.current ? -1 : 1);
    previous.current = page;
  }, [slots, page, size, opts.cache]);
  useEffect(() => {
    if (panel) modal.current?.showModal();
    else modal.current?.close();
  }, [panel]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 3200);
    return () => clearTimeout(t);
  }, [message]);
  function change(photos: (Photo | null)[], value?: boolean) {
    if (!photos.some((p) => p && !p.conflict)) return;
    const next = new Set(marked);
    for (const p of photos) {
      if (!p || p.conflict) continue;
      if (value ?? !marked.has(p.id)) next.add(p.id);
      else next.delete(p.id);
    }
    setHistory((h) => [...h.slice(-49), marked]);
    setMarked(next);
  }
  function undo() {
    if (history.length) {
      setMarked(history[history.length - 1]);
      setHistory(history.slice(0, -1));
    }
  }
  function turn(n: number, axis: Axis = "X") {
    const next = Math.min(pages - 1, Math.max(0, n));
    if (n === page) return;
    slideGrid(gridRef.current, Math.sign(n - page), axis, next === page);
    if (next === page) return;
    setPage(next);
    focus.current = 0;
  }
  const { ref: gridRef, preview } = usePageGestures(
    !collection &&
      !menuOpen &&
      !!all.length &&
      !view &&
      !panel &&
      !busy &&
      !drop,
    page,
    pages,
    (direction) => {
      if (!lock.current) {
        setPage(page + direction);
        focus.current = 0;
      }
    },
  );
  function showPhoto(photo: Photo, slot: number) {
    setView(photo);
    setPage(Math.floor(slot / pageSize));
    focus.current = slot % pageSize;
  }
  function step(n: number) {
    const p = viewerList[at + n];
    if (p) showPhoto(p, slots.indexOf(p));
  }
  async function submit() {
    if (lock.current || !album || !chosen.length) return;
    lock.current = true;
    setPanel(null);
    setBusy(safe ? t("movingReview") : t("movingTrash"));
    try {
      const result = await invoke<{ done: string[]; error?: string }>(
        "process",
        { ids: chosen.map((p) => p.id), review: safe },
      );
      const removed = new Set([...gone, ...result.done]);
      setGone(removed);
      setMarked(new Set([...marked].filter((id) => !removed.has(id))));
      setHistory([]);
      if (result.done.length) {
        if (review) setReview(null);
        if (view) {
          // Return from review in album order. Grid slots stay fixed after deletion.
          const photos = album.photos;
          const start = photos.indexOf(view);
          let slot = start;
          while (slot < photos.length && removed.has(photos[slot].id)) slot++;
          if (slot === photos.length) {
            slot = start - 1;
            while (slot >= 0 && removed.has(photos[slot].id)) slot--;
          }
          if (slot >= 0) showPhoto(photos[slot], slot);
          else setView(undefined);
        } else if (review) setPage(savedPage.current);
      }
      if (result.error)
        fail(t("partial", { count: result.done.length, error: result.error }));
      else
        setMessage(
          t(safe ? "movedReview" : "movedTrash", { count: result.done.length }),
        );
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
      lock.current = false;
    }
  }
  const savedPage = useRef(0);
  function switchReview() {
    if (review) {
      setReview(null);
      setPage(savedPage.current);
    } else {
      savedPage.current = page;
      setReview(chosen);
      setPage(0);
    }
  }
  function full() {
    void win
      .isFullscreen()
      .then((v) => win.setFullscreen(!v))
      .catch(fail);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (menuOpen) {
        if (e.key === "Escape") {
          setMenuOpen(false);
          menuToggle.current?.focus();
        }
        return;
      }
      if (
        lock.current ||
        panel ||
        e.altKey ||
        collection ||
        (e.key === " " &&
          e.target instanceof Element &&
          e.target.closest("nav"))
      )
        return;
      const k = e.key.toLowerCase(),
        mod = e.ctrlKey || e.metaKey;
      if (e.repeat && !["arrowleft", "arrowright"].includes(k)) {
        if (k === " ") e.preventDefault();
        return;
      }
      if (mod && k === "o") void load();
      else if (k === "f" && !mod) full();
      else if (k === "?") setPanel("help");
      else if (!album) return;
      else if (mod && k === "z") undo();
      else if (k === "delete" || k === "backspace") {
        if (album.errors.length) setPanel("stats");
        else if (chosen.length) setPanel("confirm");
      } else if (k === "arrowleft" || k === "arrowright") {
        const n = k === "arrowleft" ? -1 : 1;
        if (view) step(n);
        else turn(page + n);
      } else if (view) {
        if (k === "escape" || k === " ") setView(undefined);
        else if (k === "x") change([view]);
        else if (k === "i" && !mod) option("exifExpanded");
        else return;
      } else if (mod && k === "a") change(current, true);
      else if (mod && k === "d") change(current, false);
      else if (/^[1-9]$/.test(k) && !mod) {
        focus.current = +k - 1;
        change([current[+k - 1]]);
      } else if (k === " ")
        setView(current[focus.current] ?? current.find(Boolean) ?? undefined);
      else if (k === "home" || k === "end") turn(k === "home" ? 0 : pages - 1);
      else if (k === "i" && !mod) option("info");
      else if (k === "escape" && review) switchReview();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const workspace = (
    <main inert={menuOpen}>
      <header>
        {(collection || !album) && (
          <strong className="pageTitle">
            {t(collection ? "collection" : "selection")}
          </strong>
        )}
        {!collection && album && (
          <>
            <button
              className="folder"
              onClick={() => void load()}
              title={album.root}
            >
              <FolderOpen />
              <b>{basename(album.root)}</b>
            </button>
            <button
              title={t("details")}
              onClick={() => setPanel("stats")}
              className="count"
            >
              {t("count", { count: all.length })}{" "}
              {album.orphan + album.errors.length + singles > 0 && <Info />}
            </button>
          </>
        )}
        <div className="grow" />
        {!collection && album && (
          <>
            <div className="tabs">
              <button
                className={!review ? "active" : ""}
                onClick={() => review && switchReview()}
              >
                <Grid3X3 />
                {t("all")}
              </button>
              <button
                className={review ? "active" : ""}
                disabled={!review && !marked.size}
                onClick={() => !review && switchReview()}
              >
                <ScanEye />
                {t("review")} {marked.size || ""}
              </button>
            </div>
            <button title={t("refresh")} onClick={() => void load(album.root)}>
              <RefreshCw />
            </button>
            <button
              title={t("infoTip")}
              className={opts.info ? "lit" : ""}
              onClick={() => option("info")}
            >
              <Info />
            </button>
          </>
        )}
        {!collection && album && recent.length > 0 && (
          <button title={t("recent")} onClick={() => setPanel("recent")}>
            <Clock3 />
          </button>
        )}
        {!collection && (
          <button title={t("helpTip")} onClick={() => setPanel("help")}>
            <Keyboard />
          </button>
        )}
        <button title={t("settings")} onClick={() => setPanel("settings")}>
          <Settings2 />
        </button>
        <button title={t("fullscreen")} onClick={full}>
          <Maximize />
        </button>
      </header>
      {collection ? (
        <section className="collectionPage">
          <LibraryPanel
            notify={setSharing}
            cache={opts.cache}
            showExif={opts.exifExpanded}
            toggleExif={() => option("exifExpanded")}
            load={(path) => void load(path, false)}
          />
        </section>
      ) : album && all.length ? (
        <div className="grid" ref={gridRef}>
          <div className="track">
            {[0, ...(preview ? [preview.direction] : [])].map((offset) => (
              <div
                className="sheet"
                key={offset}
                inert={!!offset}
                style={
                  offset
                    ? {
                        transform: `translate${preview!.axis}(${offset * 100}%)`,
                      }
                    : undefined
                }
              >
                {slots
                  .slice((page + offset) * 9, (page + offset + 1) * 9)
                  .map((p, i) =>
                    !p ? (
                      <div className="hole" key={i}>
                        <Check />
                      </div>
                    ) : (
                      <button
                        key={p.id}
                        className={"tile " + (marked.has(p.id) ? "marked" : "")}
                        title={p.name}
                        aria-pressed={marked.has(p.id)}
                        onMouseEnter={() => {
                          focus.current = i;
                        }}
                        onFocus={() => {
                          focus.current = i;
                        }}
                        onClick={(e) => {
                          if (e.detail === 2) {
                            if (!p.conflict) undo();
                            setView(p);
                          } else if (p.conflict) setMessage(t("conflictMark"));
                          else change([p]);
                        }}
                      >
                        <Thumbnail src={url(p.id, size, opts.cache)} />
                        <kbd>{i + 1}</kbd>
                        {marked.has(p.id) && (
                          <span className="badge">
                            <Check />
                          </span>
                        )}
                        {(opts.info || !p.paired) && (
                          <div className="caption">
                            <span>{opts.info && basename(p.name)}</span>
                            <small>
                              {p.conflict
                                ? t("conflict")
                                : p.paired
                                  ? t("raw")
                                  : t("single")}
                            </small>
                          </div>
                        )}
                      </button>
                    ),
                  )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <section className="welcome">
          <img src="/stack.svg" alt="" />
          <h1>{album ? t("empty") : t("drop")}</h1>
          {album && album.orphan > 0 && (
            <p>{t("orphanCount", { count: album.orphan })}</p>
          )}
          <button className="primary" onClick={() => void load()}>
            <FolderOpen />
            {t("open")}
            <kbd>
              {t("openKey", {
                modifier: navigator.platform.includes("Mac") ? "⌘" : "Ctrl",
              })}
            </kbd>
          </button>
          {recent.length > 0 && (
            <button className="muted" onClick={() => setPanel("recent")}>
              <Clock3 />
              {t("recent")}
            </button>
          )}
        </section>
      )}
      {!collection && album && all.length ? (
        <footer>
          <div className="selection">
            <button title={t("undo")} disabled={!history.length} onClick={undo}>
              <Undo2 />
            </button>
            <span>{t("marked", { count: chosen.length })}</span>
            {chosen.length > 0 && <small>{format(bytes)}</small>}
          </div>
          <div className="pager">
            <button
              disabled={!page}
              onClick={() => turn(page - 1)}
              title={t("previous")}
            >
              <ChevronLeft />
            </button>
            <b>
              {page + 1} <span>/</span> {pages}
            </b>
            <button
              disabled={page + 1 >= pages}
              onClick={() => turn(page + 1)}
              title={t("next")}
            >
              <ChevronRight />
            </button>
          </div>
          <div className="end">
            <button
              className={safe ? "primary" : "danger"}
              disabled={!chosen.length || !!album.errors.length}
              onClick={() => setPanel("confirm")}
            >
              {safe ? <FolderInput /> : <Trash2 />}
              {safe ? t("toReview") : t("toTrash")}
            </button>
          </div>
        </footer>
      ) : null}
      {view && (
        <Viewer
          index={at}
          photos={viewerList}
          thumbnail={(p) => url(p.id, size, opts.cache)}
          active={!panel && !busy && !drop}
          photo={view}
          showExif={opts.exifExpanded}
          toggleExif={() => option("exifExpanded")}
          close={() => setView(undefined)}
          step={step}
          atStart={at <= 0}
          atEnd={at + 1 === viewerList.length}
          marked={marked.has(view.id)}
          toggle={() => change([view])}
        />
      )}
      <dialog
        ref={modal}
        onCancel={() => setPanel(null)}
        onClick={(e) => {
          if (e.target === modal.current) setPanel(null);
        }}
      >
        <article>
          <button
            className="close"
            title={t("close")}
            onClick={() => setPanel(null)}
          >
            <X />
          </button>
          {panel === "help" && (
            <>
              <h2>{t("help")}</h2>
              {shortcutIds.map((id, i) => (
                <label key={id}>
                  {t(id)}
                  <kbd>{t(`key${i}` as Key)}</kbd>
                </label>
              ))}
            </>
          )}
          {panel === "recent" && (
            <>
              <h2>{t("recent")}</h2>
              {recent.map((p) => (
                <button className="path" key={p} onClick={() => void load(p)}>
                  <FolderOpen />
                  {p}
                </button>
              ))}
              <button
                onClick={() => {
                  setRecent([]);
                  localStorage.removeItem("recent");
                  setPanel(null);
                }}
              >
                {t("forget")}
              </button>
            </>
          )}
          {panel === "settings" && (
            <>
              <h2>{t("preferences")}</h2>
              <label>
                {t("language")}
                <select
                  value={language}
                  onChange={(e) => void switchLanguage(e.target.value)}
                >
                  {Object.entries(locales).map(([code, dict]) => (
                    <option key={code} value={code}>
                      {dict.selfName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("recursive")}
                <input
                  type="checkbox"
                  checked={opts.recursive}
                  onChange={() => {
                    option("recursive");
                    if (album && !collection)
                      void load(album.root, !opts.recursive);
                  }}
                />
              </label>
              <label>
                {t("info")}
                <input
                  type="checkbox"
                  checked={opts.info}
                  onChange={() => option("info")}
                />
              </label>
              <label>
                {t("disk")}
                <input
                  type="checkbox"
                  checked={opts.cache}
                  onChange={() => option("cache")}
                />
              </label>
              <label>
                {t("cache")}
                <button
                  onClick={() =>
                    void invoke("clear_cache")
                      .then(() => {
                        setPanel(null);
                        setMessage(t("cleared"));
                      })
                      .catch(fail)
                  }
                >
                  {t("clear")}
                </button>
              </label>
              <label>
                {t("safe", { folder: t("reviewFolder") })}
                <input
                  type="checkbox"
                  checked={safe}
                  onChange={() => setSafe(!safe)}
                />
              </label>
              <p>{t("safeHint")}</p>
            </>
          )}
          {panel === "stats" && album && (
            <>
              <h2>{t("stats")}</h2>
              <p>{album.root}</p>
              <label>
                {t("pair")}
                <b>{all.filter((p) => p.paired).length}</b>
              </label>
              <label>
                {t("single")}
                <b>{singles}</b>
              </label>
              <label>
                {t("orphan")}
                <b>{album.orphan}</b>
              </label>
              <label>
                {t("ambiguous")}
                <b>{all.filter((p) => p.conflict).length}</b>
              </label>
              {album.errors.length > 0 && (
                <p>
                  {t("incomplete")}
                  {album.errors.slice(0, 4).join(t("separator"))}
                </p>
              )}
            </>
          )}
          {panel === "error" && (
            <>
              <h2>
                <TriangleAlert /> {t("failed")}
              </h2>
              <p>{error}</p>
              <button className="plain" onClick={() => setPanel(null)}>
                {t("ok")}
              </button>
            </>
          )}
          {panel === "confirm" && (
            <>
              <h2>
                {t(safe ? "askReview" : "askTrash", { count: chosen.length })}
              </h2>
              <p>
                {safe
                  ? t("safeDetail", { folder: t("reviewFolder") })
                  : t("trashDetail")}
              </p>
              <label>
                {t("jpg")}
                <b>{chosen.length}</b>
              </label>
              <label>
                {t("arw")}
                <b>{files - chosen.length}</b>
              </label>
              <label>
                {t("fileCount", { count: files })}
                <b>{format(bytes)}</b>
              </label>
              <div className="actions">
                <button autoFocus onClick={() => setPanel(null)}>
                  {t("cancel")}
                </button>
                <button
                  className={safe ? "primary" : "danger"}
                  onClick={submit}
                >
                  {t(safe ? "confirmReview" : "confirmTrash")}
                </button>
              </div>
            </>
          )}
        </article>
      </dialog>
      {message && <aside>{message}</aside>}
      {(drop || busy) && (
        <div className="overlay">
          {busy ? (
            <>
              <LoaderCircle className="spin" />
              {busy}
            </>
          ) : (
            <>
              <FolderOpen />
              {t("release")}
            </>
          )}
        </div>
      )}
    </main>
  );
  return (
    <>
      <nav
        className="sidebar"
        aria-label={t("navigation")}
        data-expanded={menuOpen}
        inert={!!view || !!busy || drop}
      >
        <div className="sidebarTop">
          <button
            ref={menuToggle}
            title={t(menuOpen ? "collapseMenu" : "expandMenu")}
            aria-label={t(menuOpen ? "collapseMenu" : "expandMenu")}
            aria-expanded={menuOpen}
            aria-controls="destinations"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <PanelLeftClose /> : <Menu />}
          </button>
          {menuOpen && <strong>{t("appName")}</strong>}
        </div>
        <div id="destinations">
          <button
            aria-current={collection ? "page" : undefined}
            onClick={() => navigate(true)}
          >
            <Images />
            <span>{t("collection")}</span>
            {sharing && <i title={t("lanShare")} />}
          </button>
          <button
            aria-current={!collection ? "page" : undefined}
            onClick={() => navigate(false)}
          >
            <Grid3X3 />
            <span>{t("selection")}</span>
          </button>
        </div>
      </nav>
      {menuOpen && (
        <div className="menuShade" onClick={() => setMenuOpen(false)} />
      )}
      {workspace}
    </>
  );
}
