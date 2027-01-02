import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Folder,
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
import "./library.css";

type Status = {
  root: string | null;
  albums: { name: string; path: string; shared: boolean }[];
  addresses: string[];
  code: string | null;
  sharing: boolean;
  error: string | null;
};
type Request =
  | { action: "status" | "refresh" | "stop" }
  | { action: "select"; path: string; name?: string }
  | { action: "create" | "reveal"; name: string }
  | { action: "share"; name: string; enabled: boolean };
export const libraryRequest = (request: Request) =>
  invoke<Status>("manage_library", { request });

export default function LibraryPanel({
  load,
  notify,
}: {
  load: (path: string) => void;
  notify: (on: boolean) => void;
}) {
  const [data, setData] = useState<Status>();
  const [mode, setMode] = useState<"library" | "album" | "switch">();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  async function run(request: Request) {
    setBusy(true);
    setError("");
    setCopied("");
    try {
      const result = await libraryRequest(request);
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
                <button onClick={() => setMode("switch")}>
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
                <strong>
                  {t("albumList")} · {data.albums.length}
                </strong>
                <button
                  disabled={mode === "album"}
                  onClick={() => setMode("album")}
                >
                  <FolderPlus />
                  {t("newAlbum")}
                </button>
                <small>{t("shareColumn")}</small>
              </div>
            </>
          )}
          {(mode === "album" || mode === "library") && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim())
                  void (mode === "album"
                    ? run({ action: "create", name: name.trim() })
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
                  setMode(
                    data.root && mode === "library" ? "switch" : undefined,
                  );
                  setName("");
                }}
              >
                {t("cancel")}
              </button>
              <button className="primary" disabled={!name.trim()}>
                {t(mode === "album" ? "create" : "chooseParent")}
              </button>
            </form>
          )}
          {data.root && mode !== "switch" && mode !== "library" && (
            <>
              <div className="albumRows">
                {!data.albums.length && <p>{t("emptyLibrary")}</p>}
                {data.albums.map((a) => (
                  <div className="albumRow" key={a.path}>
                    <button
                      className="albumOpen"
                      title={a.path}
                      onClick={() => load(a.path)}
                    >
                      <Folder />
                      <strong>{a.name}</strong>
                    </button>
                    <button
                      title={t("revealAlbum")}
                      onClick={() =>
                        void run({ action: "reveal", name: a.name })
                      }
                    >
                      <ExternalLink />
                    </button>
                    <button
                      role="switch"
                      title={t("shareAlbum", { name: a.name })}
                      aria-label={t("shareAlbum", { name: a.name })}
                      aria-checked={a.shared}
                      onClick={() =>
                        void run({
                          action: "share",
                          name: a.name,
                          enabled: !a.shared,
                        })
                      }
                    >
                      <i />
                    </button>
                  </div>
                ))}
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
