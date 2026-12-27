import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Aperture,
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
import Viewer from "./Viewer";
import "./App.css";

const win = getCurrentWindow();
const basename = (s: string) => s.split(/[\\/]/).pop();
const format = (n: number) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + " GB"
    : (n / 1048576).toFixed(1) + " MB";
const shortcuts = [
  ["1 – 9", "切换对应照片的废片标记"],
  ["← / →", "翻页 · 大图模式逐张切换"],
  ["Space", "查看当前照片或退出大图"],
  ["X", "大图中标记或取消标记"],
  ["⌘ / Ctrl + A · D", "全选 · 取消当前页"],
  ["⌘ / Ctrl + Z", "撤销上一次标记"],
  ["⌘ / Ctrl + O", "打开文件夹"],
  ["Delete / ⌫", "复核并确认处理"],
  ["Home / End", "首页 · 末页"],
  ["I · F", "照片信息 · 全屏"],
  ["Esc", "关闭弹窗或退出预览"],
];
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
  const [album, setAlbum] = useState<Album>();
  const [recent, setRecent] = useState(initialRecent);
  const [opts, setOpts] = useState({
    info: true,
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
          title: "打开照片文件夹",
        }));
      if (!root) return;
      setBusy("正在配对 JPG 与 ARW…");
      setPanel(null);
      await write;
      const saved = await invoke<string | null>("session", { root });
      const data = await invoke<Album>("open_folder", { root, recursive });
      const state: Saved = saved ? JSON.parse(saved) : { ids: [], page: 0 };
      const ids = new Set(state.ids);
      const pos = data.photos.findIndex((p) => p.id === state.anchor);
      focus.current = 0;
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
    void invoke<string | null>("startup_folder")
      .then((path) => {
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
      .catch((e) => setMessage("进度保存失败 " + e));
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
  function turn(n: number) {
    setPage(Math.min(pages - 1, Math.max(0, n)));
    focus.current = 0;
  }
  function step(n: number) {
    const p = viewerList[at + n];
    if (p) {
      setView(p);
      const i = slots.indexOf(p);
      setPage(Math.floor(i / 9));
      focus.current = i % 9;
    }
  }
  async function submit() {
    if (lock.current || !chosen.length) return;
    lock.current = true;
    setPanel(null);
    setBusy(safe ? "正在移入待复核目录…" : "正在移入回收站…");
    try {
      const result = await invoke<{ done: string[]; error?: string }>(
        "process",
        { ids: chosen.map((p) => p.id), review: safe },
      );
      const removed = new Set([...gone, ...result.done]);
      setGone(removed);
      setMarked(new Set([...marked].filter((id) => !removed.has(id))));
      setHistory([]);
      if (review) {
        setReview(null);
        setPage(savedPage.current);
      }
      setView(undefined);
      if (result.error)
        fail("已完成 " + result.done.length + " 组，随后停止。" + result.error);
      else
        setMessage(
          "已将 " +
            result.done.length +
            " 张照片移入" +
            (safe ? "废片待复核" : "系统回收站"),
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
      if (lock.current || panel || e.altKey) return;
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
  return (
    <main>
      <header>
        <div className="brand">
          <Aperture /> {!album && "Photo Selector"}
        </div>
        {album && (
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
              title="查看配对详情"
              onClick={() => setPanel("stats")}
              className="count"
            >
              {all.length} 张{" "}
              {album.orphan + album.errors.length + singles > 0 && <Info />}
            </button>
          </>
        )}
        <div className="grow" />
        {album && (
          <>
            <div className="tabs">
              <button
                className={!review ? "active" : ""}
                onClick={() => review && switchReview()}
              >
                <Grid3X3 />
                全部
              </button>
              <button
                className={review ? "active" : ""}
                disabled={!review && !marked.size}
                onClick={() => !review && switchReview()}
              >
                <ScanEye />
                复核 {marked.size || ""}
              </button>
            </div>
            <button
              title="刷新并重新排列"
              onClick={() => void load(album.root)}
            >
              <RefreshCw />
            </button>
            <button
              title="照片信息 (I)"
              className={opts.info ? "lit" : ""}
              onClick={() => option("info")}
            >
              <Info />
            </button>
          </>
        )}
        {recent.length > 0 && (
          <button title="最近打开" onClick={() => setPanel("recent")}>
            <Clock3 />
          </button>
        )}
        <button title="快捷键 (?)" onClick={() => setPanel("help")}>
          <Keyboard />
        </button>
        <button title="设置" onClick={() => setPanel("settings")}>
          <Settings2 />
        </button>
        <button title="全屏 (F)" onClick={full}>
          <Maximize />
        </button>
      </header>
      {album && all.length ? (
        <div className="grid">
          {current.map((p, i) =>
            !p ? (
              <div className="hole" key={i}>
                <Check /> 已移出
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
                  } else if (p.conflict) setMessage("同名文件冲突，已禁止标记");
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
                        ? "配对冲突"
                        : p.paired
                          ? "RAW + JPG"
                          : "仅 JPG"}
                    </small>
                  </div>
                )}
              </button>
            ),
          )}
        </div>
      ) : (
        <section className="welcome">
          <img src="/stack.svg" alt="" />
          <h1>{album ? "当前目录没有可筛选的 JPG" : "打开照片文件夹"}</h1>
          <p>
            {album
              ? "仅 RAW " + album.orphan + " 张 · 可在设置中开启子目录扫描"
              : "拖入文件夹，自动配对同名的 JPG 和索尼 ARW"}
          </p>
          <button className="primary" onClick={() => void load()}>
            <FolderOpen />
            选择文件夹
            <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} O</kbd>
          </button>
          {recent.length > 0 && (
            <button className="muted" onClick={() => setPanel("recent")}>
              <Clock3 />
              最近打开
            </button>
          )}
        </section>
      )}
      {album && all.length ? (
        <footer>
          <div className="selection">
            <button title="撤销标记" disabled={!history.length} onClick={undo}>
              <Undo2 />
            </button>
            <span>
              已标记 <b>{chosen.length}</b> 张
            </span>
            {chosen.length > 0 && <small>{format(bytes)}</small>}
          </div>
          <div className="pager">
            <button
              disabled={!page}
              onClick={() => turn(page - 1)}
              title="上一页"
            >
              <ChevronLeft />
            </button>
            <b>
              {page + 1} <span>/</span> {pages}
            </b>
            <button
              disabled={page + 1 >= pages}
              onClick={() => turn(page + 1)}
              title="下一页"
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
              {safe ? "移入待复核" : "移入回收站"}
            </button>
          </div>
        </footer>
      ) : (
        <footer className="guide">
          <kbd>1 – 9</kbd>标记废片<kbd>← →</kbd>翻页<kbd>Space</kbd>查看大图
        </footer>
      )}
      {view && (
        <Viewer
          key={view.id}
          photo={view}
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
          <button className="close" title="关闭" onClick={() => setPanel(null)}>
            <X />
          </button>
          {panel === "help" && (
            <>
              <h2>键盘快捷键</h2>
              {shortcuts.map(([k, v]) => (
                <label key={k}>
                  {v}
                  <kbd>{k}</kbd>
                </label>
              ))}
            </>
          )}
          {panel === "recent" && (
            <>
              <h2>最近打开</h2>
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
                清除列表
              </button>
            </>
          )}
          {panel === "settings" && (
            <>
              <h2>偏好设置</h2>
              <label>
                包含子文件夹
                <input
                  type="checkbox"
                  checked={opts.recursive}
                  onChange={() => {
                    option("recursive");
                    if (album) void load(album.root, !opts.recursive);
                  }}
                />
              </label>
              <label>
                显示文件名与配对信息
                <input
                  type="checkbox"
                  checked={opts.info}
                  onChange={() => option("info")}
                />
              </label>
              <label>
                缓存预览到磁盘
                <input
                  type="checkbox"
                  checked={opts.cache}
                  onChange={() => option("cache")}
                />
              </label>
              <label>
                预览缓存 · 启动时清理至 2 GB
                <button
                  onClick={() =>
                    void invoke("clear_cache")
                      .then(() => {
                        setPanel(null);
                        setMessage("已清空磁盘缓存");
                      })
                      .catch(fail)
                  }
                >
                  立即清空
                </button>
              </label>
              <label>
                改为移入「废片待复核」
                <input
                  type="checkbox"
                  checked={safe}
                  onChange={() => setSafe(!safe)}
                />
              </label>
              <p>
                开启后将文件成对移入原目录下的子文件夹，适合无法使用回收站的存储卡。仅本次运行生效。
              </p>
            </>
          )}
          {panel === "stats" && album && (
            <>
              <h2>目录详情</h2>
              <p>{album.root}</p>
              <label>
                RAW + JPG<b>{all.filter((p) => p.paired).length}</b>
              </label>
              <label>
                仅 JPG<b>{singles}</b>
              </label>
              <label>
                仅 RAW · 不处理<b>{album.orphan}</b>
              </label>
              <label>
                配对冲突 · 禁止标记<b>{all.filter((p) => p.conflict).length}</b>
              </label>
              {album.errors.length > 0 && (
                <p>
                  目录读取不完整，已禁用文件操作。
                  {album.errors.slice(0, 4).join("、")}
                </p>
              )}
            </>
          )}
          {panel === "error" && (
            <>
              <h2>
                <TriangleAlert /> 操作未完成
              </h2>
              <p>{error}</p>
              <button className="plain" onClick={() => setPanel(null)}>
                知道了
              </button>
            </>
          )}
          {panel === "confirm" && (
            <>
              <h2>
                将 {chosen.length} 张照片移入{safe ? "待复核目录" : "回收站"}？
              </h2>
              <p>
                包含所有页面的标记。
                {safe
                  ? "文件将移到各自目录下的「废片待复核」。"
                  : "同名 ARW 会一并移入系统回收站。无法回收时将停止操作。"}
              </p>
              <label>
                JPG<b>{chosen.length}</b>
              </label>
              <label>
                ARW<b>{files - chosen.length}</b>
              </label>
              <label>
                共 {files} 个文件<b>{format(bytes)}</b>
              </label>
              <div className="actions">
                <button autoFocus onClick={() => setPanel(null)}>
                  取消
                </button>
                <button
                  className={safe ? "primary" : "danger"}
                  onClick={submit}
                >
                  确认移入{safe ? "待复核" : "回收站"}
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
              松开以打开照片文件夹
            </>
          )}
        </div>
      )}
    </main>
  );
}
