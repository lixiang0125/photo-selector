import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Images,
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
  children: AlbumNode[];
};
type Status = {
  root: string | null;
  albums: AlbumNode[];
  addresses: string[];
  code: string | null;
  sharing: boolean;
  error: string | null;
};
type Request =
  | { action: "status" | "refresh" | "stop" }
  | { action: "select"; path: string; name?: string }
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
  const [mode, setMode] = useState<"library" | "album" | "switch">();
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
      if (request.action === "select") branches = [];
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
      const path = await open({
        directory: true,
        multiple: false,
        title: t(create ? "chooseParent" : "chooseLibrary"),
      });
      if (path)
        await run({
          action: "select",
          path,
          name: create ? name.trim() : undefined,
        });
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
  const form = (mode === "album" || mode === "library") && (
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
        placeholder={t(mode === "album" ? "albumName" : "libraryName")}
      />
      <button
        type="button"
        onClick={() => {
          setMode(data?.root && mode === "library" ? "switch" : undefined);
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
  function tree(nodes: AlbumNode[]): React.ReactNode {
    return (
      <ul>
        {nodes.map((a) => {
          const key = a.relative;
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
                  title={a.path}
                  onClick={() => setBrowsing(key)}
                >
                  {open ? <FolderOpen /> : <Folder />}
                  <strong>{a.name}</strong>
                </button>
                <button
                  className="albumTool"
                  title={add}
                  aria-label={add}
                  onClick={() => newAlbum(key)}
                >
                  <Plus />
                </button>
                <button
                  className="albumTool"
                  title={t("revealAlbum")}
                  onClick={() => void run({ action: "reveal", name: key })}
                >
                  <ExternalLink />
                </button>
                <button
                  role="switch"
                  title={t("shareAlbum", { name: key })}
                  aria-label={t("shareAlbum", { name: key })}
                  aria-checked={a.shared}
                  onClick={() =>
                    void run({ action: "share", name: key, enabled: !a.shared })
                  }
                >
                  <i />
                </button>
              </div>
              {mode === "album" && parent === key && form}
              {open && tree(a.children)}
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
        navigate={setBrowsing}
        {...options}
      />
    );
  return (
    <div className="library">
      {data && (!data.root || mode === "switch" || mode === "library") && (
        <FolderHeart className="collectionMark" />
      )}
      <h2>{t("photoLibrary")}</h2>
      {data && (
        <fieldset disabled={busy}>
          {!data.root || mode === "switch" || mode === "library" ? (
            <div className="setup">
              <p>{t(data.root ? "switchWarning" : "libraryHint")}</p>
              {mode !== "library" && (
                <div className="setupActions">
                  <button
                    className="primary"
                    onClick={() => void choose(false)}
                  >
                    <FolderOpen />
                    {t("chooseLibrary")}
                  </button>
                  <button onClick={() => setMode("library")}>
                    <FolderPlus />
                    {t("newLibrary")}
                  </button>
                  {data.root && (
                    <button onClick={() => setMode(undefined)}>
                      {t("cancel")}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="libraryRoot">
                <FolderOpen />
                <span title={data.root}>
                  <bdi dir="ltr">{data.root}</bdi>
                </span>
                <button onClick={() => setBrowsing("")}>
                  <Images />
                  {t("browsePhotos")}
                </button>
                <button
                  onClick={() => {
                    setParent("");
                    setName("");
                    setMode("switch");
                  }}
                >
                  {t("changeLibrary")}
                </button>
                <button
                  title={t("reloadLibrary")}
                  onClick={() => void run({ action: "refresh" })}
                >
                  <RefreshCw />
                </button>
              </div>
              <div className="albumHead">
                <strong>{t("albumList")}</strong>
                <button
                  disabled={mode === "album"}
                  onClick={() => newAlbum("")}
                >
                  <FolderPlus />
                  {t("newAlbum")}
                </button>
                <small>{t("shareColumn")}</small>
              </div>
            </>
          )}
          {(!parent || mode === "library") && form}
          {data.root && mode !== "switch" && mode !== "library" && (
            <>
              <div className="albumRows">
                {!data.albums.length && <p>{t("emptyLibrary")}</p>}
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
