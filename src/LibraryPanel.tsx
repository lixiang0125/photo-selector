import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  FolderMinus,
  Folder,
  ChevronRight,
  Plus,
  FolderHeart,
  FolderOpen,
  FolderPlus,
  Check,
  Copy,
  RefreshCw,
  Wifi,
  ExternalLink,
} from "lucide-react";
import { t } from "./i18n";
import AlbumBrowser, { BrowserOptions } from "./AlbumBrowser";
import "./library.css";

type AlbumNode = {
  name: string;
  relative: string;
  path: string;
  shared: boolean;
  branch: boolean;
  offline: boolean;
  children: AlbumNode[];
};
type Status = {
  albums: AlbumNode[];
  addresses: string[];
  code: string | null;
  sharing: boolean;
  error: string | null;
};
type Request =
  | { action: "status" | "refresh" | "stop" }
  | { action: "add"; paths: string[] }
  | { action: "new"; path: string; name: string }
  | { action: "remove"; name: string }
  | { action: "create"; name: string; parent: string }
  | { action: "reveal"; name: string }
  | { action: "share"; name: string; enabled: boolean };
export const libraryRequest = (request: Request, expanded?: string[]) =>
  invoke<Status>("manage_library", { request, expanded });

export default function LibraryPanel({
  notify,
  ...options
}: BrowserOptions & {
  notify: (on: boolean) => void;
}) {
  const [browsing, setBrowsing] = useState<string | null>(null);
  const [data, setData] = useState<Status>();
  const [mode, setMode] = useState<"new" | "album" | "remove">();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [parent, setParent] = useState("");
  const [expanded, setExpanded] = useState<string[]>(() =>
    JSON.parse(sessionStorage.getItem("albumBranches") || "[]"),
  );
  function newAlbum(key: string) {
    setParent(key);
    setName("");
    setMode("album");
  }
  async function run(request: Request, branches = expanded) {
    setBusy(true);
    setError("");
    setCopied("");
    try {
      if (request.action === "remove")
        branches = branches.filter(
          (key) => key !== request.name && !key.startsWith(request.name + "/"),
        );
      if (
        request.action === "create" &&
        request.parent &&
        !branches.includes(request.parent)
      )
        branches = [...branches, request.parent];
      const result = await libraryRequest(request, branches);
      setExpanded(branches);
      sessionStorage.setItem("albumBranches", JSON.stringify(branches));
      setParent("");
      setData(result);
      notify(!!result.code);
      setMode(undefined);
      setName("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run({ action: "status" });
  }, []);
  async function choose(create: boolean) {
    try {
      if (create) {
        const path = await open({
          directory: true,
          multiple: false,
          title: t("chooseParent"),
        });
        if (path) await run({ action: "new", path, name: name.trim() });
      } else {
        const paths = await open({
          directory: true,
          multiple: true,
          title: t("addAlbums"),
        });
        if (paths?.length) await run({ action: "add", paths });
      }
    } catch (e) {
      setError(String(e));
    }
  }
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url + "/" + data!.code + "/");
      setCopied(url);
    } catch {
      setError(t("copyFailed"));
    }
  }
  const form = (mode === "album" || mode === "new") && (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim())
          void (mode === "album"
            ? run({ action: "create", name: name.trim(), parent })
            : choose(true));
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("albumName")}
      />
      <button
        type="button"
        onClick={() => {
          setMode(undefined);
          setName("");
        }}
      >
        {t("cancel")}
      </button>
      <button className="primary" disabled={!name.trim()}>
        {t(mode === "album" ? "create" : "chooseParent")}
      </button>
    </form>
  );
  function tree(nodes: AlbumNode[], prefix = ""): React.ReactNode {
    return (
      <ul>
        {nodes.map((a) => {
          const key = a.relative;
          const label = prefix + a.name;
          const remove = t("removeAlbum", { name: a.name });
          const open = a.branch && expanded.includes(key);
          const action = t(open ? "collapseAlbum" : "expandAlbum", {
            name: a.name,
          });
          const add = t("addChild", { name: a.name });
          return (
            <li key={key}>
              <div className="albumRow">
                {a.branch ? (
                  <button
                    className="twisty"
                    title={action}
                    aria-label={action}
                    aria-expanded={open}
                    onClick={() =>
                      void run(
                        { action: "status" },
                        open
                          ? expanded.filter((k) => k !== key)
                          : [...expanded, key],
                      )
                    }
                  >
                    <ChevronRight />
                  </button>
                ) : (
                  <span className="twisty" />
                )}
                <button
                  className="albumOpen"
                  disabled={a.offline}
                  aria-label={a.name}
                  title={a.path}
                  onClick={() => setBrowsing(key)}
                >
                  {open ? <FolderOpen /> : <Folder />}
                  <span className="albumCaption">
                    <strong>{a.name}</strong>
                    {!prefix && (
                      <small>
                        <bdi>{a.path}</bdi>
                      </small>
                    )}
                    {a.offline && <small>{t("offline")}</small>}
                  </span>
                </button>
                <button
                  className="albumTool"
                  disabled={a.offline}
                  title={add}
                  aria-label={add}
                  onClick={() => newAlbum(key)}
                >
                  <Plus />
                </button>
                <button
                  className="albumTool"
                  disabled={a.offline}
                  title={t("revealAlbum")}
                  onClick={() => void run({ action: "reveal", name: key })}
                >
                  <ExternalLink />
                </button>
                {!prefix && (
                  <button
                    className="albumTool"
                    title={remove}
                    aria-label={remove}
                    onClick={() => {
                      setParent(key);
                      setMode("remove");
                    }}
                  >
                    <FolderMinus />
                  </button>
                )}
                <button
                  disabled={a.offline && !a.shared}
                  role="switch"
                  title={t("shareAlbum", { name: label })}
                  aria-label={t("shareAlbum", { name: label })}
                  aria-checked={a.shared}
                  onClick={() =>
                    void run({ action: "share", name: key, enabled: !a.shared })
                  }
                >
                  <i />
                </button>
              </div>
              {mode === "album" && parent === key && form}
              {mode === "remove" && parent === key && (
                <div className="removeAlbum">
                  <span>{t("removeHint")}</span>
                  <button onClick={() => setMode(undefined)}>
                    {t("cancel")}
                  </button>
                  <button
                    className="plain"
                    onClick={() => void run({ action: "remove", name: key })}
                  >
                    {t("remove")}
                  </button>
                </div>
              )}
              {open && tree(a.children, label + "/")}
            </li>
          );
        })}
      </ul>
    );
  }
  if (browsing !== null)
    return (
      <AlbumBrowser
        key={browsing}
        relative={browsing}
        rootName={
          data!.albums.find((a) => a.relative === browsing.split("/")[0])!.name
        }
        navigate={setBrowsing}
        {...options}
      />
    );
  const empty = !data?.albums.length;
  const actions = (
    <>
      <button className="primary" onClick={() => void choose(false)}>
        <FolderOpen />
        {t("addAlbums")}
      </button>
      <button
        onClick={() => {
          setName("");
          setParent("");
          setMode("new");
        }}
      >
        <FolderPlus />
        {t("newAlbum")}
      </button>
    </>
  );
  return (
    <div className="library">
      {data && empty && <FolderHeart className="collectionMark" />}
      {data && (
        <fieldset disabled={busy}>
          {empty ? (
            <div className="setup">
              <h2>{t("photoLibrary")}</h2>
              <p>{t("libraryHint")}</p>
              {mode === "new" ? (
                form
              ) : (
                <div className="setupActions">{actions}</div>
              )}
            </div>
          ) : (
            <>
              <div className="libraryRoot">
                <h2>{t("photoLibrary")}</h2>
                {actions}
                <button
                  title={t("reloadLibrary")}
                  onClick={() => void run({ action: "refresh" })}
                >
                  <RefreshCw />
                </button>
              </div>
              {mode === "new" && form}
              <div className="albumRows">
                <div className="albumHead">
                  <strong>
                    {t("albumList")} · {data.albums.length}
                  </strong>
                  <small>{t("shareColumn")}</small>
                </div>
                {tree(data.albums)}
              </div>
              <div className="lan">
                <div className="lanHead">
                  <Wifi />
                  <strong>{t("lanShare")}</strong>
                  {data.sharing && (
                    <button onClick={() => void run({ action: "stop" })}>
                      {t("stopShare")}
                    </button>
                  )}
                </div>
                {data.code && (
                  <>
                    {data.addresses.map((url) => (
                      <div className="lanLink" key={url}>
                        <code>{url}</code>
                        <button
                          title={t("copyLink")}
                          onClick={() => void copy(url)}
                        >
                          {copied === url ? (
                            <>
                              <Check />
                              {t("linkCopied")}
                            </>
                          ) : (
                            <>
                              <Copy />
                              {t("copyShort")}
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                    <div className="lanCode">
                      {t("accessCode")} <code>{data.code}</code>
                    </div>
                  </>
                )}
                <p>
                  {t("shareHint")}
                  <br />
                  {t("trustedLan")}
                </p>
              </div>
            </>
          )}
        </fieldset>
      )}
      {(error || data?.error) && <p role="alert">{error || data?.error}</p>}
    </div>
  );
}
