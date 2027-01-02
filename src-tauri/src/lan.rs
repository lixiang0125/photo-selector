use crate::{
    i18n::t,
    library::{Launch, folder_name, plain, valid},
};
use axum::{
    Router,
    body::Body,
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode, Uri},
    response::{Html, IntoResponse, Response},
    routing::get,
};
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, Read, Write},
    net::{Ipv4Addr, SocketAddr},
    path::Path,
    sync::Arc,
};
use tokio::sync::Semaphore;
use tokio_util::io::ReaderStream;

#[derive(Clone)]
struct Network {
    launch: Arc<Launch>,
    links: Arc<BTreeMap<String, String>>,
    ip: Ipv4Addr,
    mask: Ipv4Addr,
    port: u16,
    slots: Arc<Semaphore>,
}

pub fn worker() {
    let mut input = std::io::stdin().lock();
    let mut line = String::new();
    if input.read_line(&mut line).is_err() {
        return;
    }
    let Ok(launch) = serde_json::from_str::<Launch>(&line) else {
        return;
    };
    crate::i18n::select(&launch.language);
    let mut addresses = Vec::new();
    let mut runtime = None;
    if !launch.config.shared.is_empty() {
        // Private ancestors must not appear in URLs when sharing a subalbum.
        let links = Arc::new(
            launch
                .config
                .shared
                .keys()
                .map(|name| {
                    let id = if name.contains('/') {
                        format!(".{}", uuid::Uuid::new_v4().simple())
                    } else {
                        name.clone()
                    };
                    (id, name.clone())
                })
                .collect::<BTreeMap<_, _>>(),
        );
        let launch = Arc::new(launch);
        let slots = Arc::new(Semaphore::new(2));
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            // The integration runner can exercise the full HTTP stack without publishing its fixtures.
            let local = std::env::args_os()
                .nth(2)
                .is_some_and(|arg| arg == "--loopback");
            let interfaces = if local {
                vec![(Ipv4Addr::LOCALHOST, Ipv4Addr::BROADCAST)]
            } else {
                if_addrs::get_if_addrs()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|iface| {
                        if let if_addrs::IfAddr::V4(v4) = iface.addr
                            && v4.ip.is_private()
                            && !v4.netmask.is_unspecified()
                        {
                            Some((v4.ip, v4.netmask))
                        } else {
                            None
                        }
                    })
                    .collect()
            };
            for (ip, mask) in interfaces {
                let Ok(listener) =
                    tokio::net::TcpListener::bind((ip, if local { 0 } else { 8765 })).await
                else {
                    continue;
                };
                let Ok(address) = listener.local_addr() else {
                    continue;
                };
                let net = Network {
                    launch: launch.clone(),
                    links: links.clone(),
                    ip,
                    mask,
                    port: address.port(),
                    slots: slots.clone(),
                };
                addresses.push(format!("http://{address}"));
                tokio::spawn(serve(listener, net));
            }
        });
        runtime = Some(rt);
    }
    println!("{}", serde_json::to_string(&addresses).unwrap());
    let _ = std::io::stdout().flush();
    // The parent owns the only writer. EOF also shuts down after a parent crash.
    let _ = input.read(&mut [0]);
    if let Some(rt) = runtime {
        rt.shutdown_background()
    }
}

async fn serve(listener: tokio::net::TcpListener, net: Network) {
    let routes = Router::new().fallback(get(handle)).with_state(net);
    let _ = axum::serve(
        listener,
        routes.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await;
}

async fn handle(
    State(net): State<Network>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let std::net::IpAddr::V4(client) = peer.ip() else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let host = format!("{}:{}", net.ip, net.port);
    if (client.to_bits() ^ net.ip.to_bits()) & net.mask.to_bits() != 0
        || headers.get("host").and_then(|h| h.to_str().ok()) != Some(host.as_str())
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut res = route(net, uri.path())
        .await
        .unwrap_or_else(|| StatusCode::NOT_FOUND.into_response());
    let h = res.headers_mut();
    h.insert("cache-control", "private, no-store".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("content-security-policy","default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'".parse().unwrap());
    res
}

fn encode(s: &str) -> String {
    utf8_percent_encode(s, NON_ALPHANUMERIC).to_string()
}
fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn page(body: String) -> Response {
    Html(format!(r#"<!doctype html><html lang="{}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{}</title><style>{}</style><script defer src="/client.js"></script><main>{}</main></html>"#,crate::i18n::language(),t("photoLibrary"), include_str!("lan.css"),body)).into_response()
}

type PublicTree<'a> = BTreeMap<&'a str, Vec<(&'a str, &'a str, String)>>;
fn album_links(html: &mut String, tree: &PublicTree<'_>, parent: &str, prefix: &str) {
    let Some(children) = tree.get(parent) else {
        return;
    };
    html.push_str("<ul>");
    for &(name, id, ref title) in children {
        let label = esc(title);
        let branch = tree.contains_key(name);
        html.push_str("<li>");
        if branch {
            html.push_str("<details open><summary>");
        }
        html.push_str(&format!(
            r#"<a class="album" href="{prefix}/{}/">{label} <span>›</span></a>"#,
            encode(id)
        ));
        if branch {
            html.push_str("</summary>");
            album_links(html, tree, name, prefix);
            html.push_str("</details>");
        }
        html.push_str("</li>");
    }
    html.push_str("</ul>");
}

async fn route(net: Network, path: &str) -> Option<Response> {
    let launch = &net.launch;
    if path == "/client.js" {
        return Some(
            (
                [("content-type", "text/javascript; charset=utf-8")],
                include_str!("lan.js"),
            )
                .into_response(),
        );
    }
    let parts: Vec<_> = path.strip_prefix('/')?.split('/').collect();
    if parts.first() != Some(&launch.code.as_str()) {
        if parts.len() > 2 {
            return None;
        }
        let message = if path == "/" { "" } else { t("badCode") };
        return Some(page(format!(
            r#"<form><h1>{}</h1><input required autocomplete="off" placeholder="{}" aria-label="{}" maxlength="12"><button>{}</button><p>{message}</p></form>"#,
            t("photoLibrary"),
            t("accessCode"),
            t("accessCode"),
            t("visit")
        )));
    }
    let prefix = format!("/{}", launch.code);
    if parts.len() == 1 || parts == [launch.code.as_str(), ""] {
        let mut html = format!("<h1>{}</h1>", t("sharedAlbums"));
        let mut visible = BTreeMap::new();
        for (id, name) in net.links.iter() {
            if let Some(path) = launch.config.album(name) {
                visible.insert(name.as_str(), (id.as_str(), folder_name(&path)));
            }
        }
        // Reconnect each shared album to its closest public ancestor.
        let mut tree = PublicTree::new();
        for (&name, &(id, ref title)) in &visible {
            let mut parent = name;
            while let Some((candidate, _)) = parent.rsplit_once('/') {
                parent = candidate;
                if visible.contains_key(candidate) {
                    break;
                }
            }
            if parent == name || !visible.contains_key(parent) {
                parent = "";
            }
            tree.entry(parent)
                .or_default()
                .push((name, id, title.clone()));
        }
        album_links(&mut html, &tree, "", &prefix);
        return Some(page(html));
    }
    let id = percent_decode_str(parts.get(1)?).decode_utf8().ok()?;
    let name = net.links.get(id.as_ref())?;
    let root = launch.config.album(name)?;
    if parts.len() == 3 && parts[2].is_empty() {
        let title = folder_name(&root);
        return tokio::task::spawn_blocking(move || listing(&root, &title))
            .await
            .ok()?;
    }
    let [_, _, kind, file] = parts.as_slice() else {
        return None;
    };
    let file = percent_decode_str(file).decode_utf8().ok()?;
    if !supported(&file) || !matches!(*kind, "thumb" | "view" | "download") {
        return None;
    }
    let path = root.join(file.as_ref());
    let meta = path.symlink_metadata().ok()?;
    if !plain(&meta) || !meta.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 {
            return None;
        }
    }
    if *kind != "download" && is_raw(&file) {
        return None;
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
    let input = options.open(&path).ok()?;
    let meta = input.metadata().ok()?;
    if !meta.is_file() || !plain(&meta) || launch.config.album(name)? != root {
        return None;
    }
    let mut builder = Response::builder();
    if *kind == "thumb" {
        if meta.len() > 256 * 1024 * 1024 {
            return None;
        }
        let permit = net.slots.acquire_owned().await.ok()?;
        let data = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let mut data = Vec::new();
            input.take(256 * 1024 * 1024).read_to_end(&mut data).ok()?;
            crate::preview::thumbnail(&data, 640).ok()
        })
        .await
        .ok()??;
        return builder
            .header("content-type", "image/jpeg")
            .body(Body::from(data))
            .ok();
    }
    if *kind == "download" {
        builder = builder
            .header(
                "content-disposition",
                format!("attachment; filename*=UTF-8''{}", encode(&file)),
            )
            .header("content-type", "application/octet-stream");
    } else {
        builder = builder.header("content-type", "image/jpeg");
    }
    let stream = ReaderStream::with_capacity(tokio::fs::File::from_std(input), 128 * 1024);
    builder
        .header("content-length", meta.len())
        .body(Body::from_stream(stream))
        .ok()
}

fn is_raw(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".arw")
}
fn supported(name: &str) -> bool {
    valid(name)
        && (is_raw(name)
            || name.to_ascii_lowercase().ends_with(".jpg")
            || name.to_ascii_lowercase().ends_with(".jpeg"))
}
fn listing(root: &Path, title: &str) -> Option<Response> {
    let mut files = Vec::new();
    for item in fs::read_dir(root).ok()?.flatten() {
        if let Ok(name) = item.file_name().into_string()
            && supported(&name)
            && let Ok(meta) = item.path().symlink_metadata()
            && meta.is_file()
            && plain(&meta)
        {
            files.push(name)
        }
    }
    files.sort_by(|a, b| natord::compare_ignore_case(a, b));
    let mut html = format!(
        r#"<header><a href="../">‹ {}</a><h1>{}</h1></header><section>"#,
        t("sharedAlbums"),
        esc(title)
    );
    if files.is_empty() {
        html.push_str(t("empty"))
    }
    let mut groups = std::collections::HashMap::new();
    for f in &files {
        groups
            .entry(f.rsplit_once('.')?.0.to_lowercase())
            .or_insert_with(Vec::new)
            .push(f);
    }
    for f in &files {
        let group = groups.remove(&f.rsplit_once('.')?.0.to_lowercase());
        let Some(group) = group else { continue };
        html.push_str("<article>");
        if group.iter().all(|n| is_raw(n)) {
            html.push_str("<div class=raw>RAW</div>")
        }
        for name in group.iter().filter(|n| !is_raw(n)) {
            let url = encode(name);
            html.push_str(&format!(r#"<a class="photo" href="view/{url}"><img loading="lazy" src="thumb/{url}" alt="{}"></a>"#,esc(name)));
        }
        for name in group {
            html.push_str(&format!(
                r#"<a download href="download/{}" title="{}"><span>{}</span> ↓</a>"#,
                encode(name),
                t("download"),
                esc(name)
            ));
        }
        html.push_str("</article>");
    }
    html.push_str(&format!(r#"</section><dialog><button aria-label="{}">×</button><img alt=""><a download>{} ↓</a></dialog>"#,t("close"),t("download")));
    Some(page(html))
}
