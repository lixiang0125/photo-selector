// Loaded exclusively by the integration test example on the disposable runner.
(async () => {
  const report = (payload) =>
    window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "smoke",
      payload,
    });
  const wait = async (stage, check) => {
    for (let i = 0; i < 300; i++) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(stage + " · " + document.body.innerText.slice(0, 800));
  };
  const key = async (key) => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
  };
  const $ = (selector) => document.querySelector(selector);
  try {
    await wait(
      "grid",
      () => document.querySelectorAll(".frame img").length === 9,
    );
    const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const library = (request) => invoke("manage_library", { request });
    const path = await invoke("startup_folder");
    const parentPath = path.slice(0, path.lastIndexOf("\\"));
    const { albums } = await invoke("manage_library", {
      request: { action: "add", paths: [parentPath, path, path] },
      expanded: [],
    });
    if (albums.length !== 2) throw Error("Multi-folder import failed");
    const sampleKey = albums.find((a) => a.name === "Samples").relative;
    const parentKey = albums.find((a) => a.relative !== sampleKey).relative;
    const state = await library({
      action: "share",
      name: sampleKey,
      enabled: true,
    });
    if (!state.addresses[0]?.startsWith("http://127.0.0.1:") || !state.code)
      throw Error("LAN worker failed");
    if ((await library({ action: "stop" })).code)
      throw Error("LAN worker still active");
    const samples = await invoke("browse_album", { relative: sampleKey });
    const parent = await invoke("browse_album", { relative: parentKey });
    if (!samples.photos.length || !parent.folders.includes("Samples"))
      throw Error("Album browsing failed");
    const dims = [...document.querySelectorAll(".frame img")]
      .slice(0, 3)
      .map((i) => [i.naturalWidth, i.naturalHeight].join("x"))
      .join();
    if (dims !== "1248x832,832x1248,832x1248") throw Error(dims);
    await key("2");
    await key(" ");
    await wait("full image", () => $(".pane img")?.naturalHeight === 9984);
    if ($(".exif")) throw Error("EXIF should start collapsed");
    await key("i");
    await wait("EXIF", () =>
      [
        "6656 × 9984",
        "ISO 800",
        "Example Camera",
        "1/500 s",
        "24-70mm F2.8",
      ].every((text) => $(".exif")?.innerText.includes(text)),
    );
    $(".viewer header button:nth-last-child(2)").click();
    await wait("zoom", () => $(".pane.zoom"));
    $(".exif-collapse").click();
    await wait("collapse", () => !$(".exif") && $(".pane.zoom"));
    $(".viewer header button:nth-last-child(2)").click();
    await wait("fit", () => !$(".pane.zoom"));
    $(".stage").dispatchEvent(
      new WheelEvent("wheel", { deltaX: -90, bubbles: true, cancelable: true }),
    );
    if ($(".stage .track").getBoundingClientRect().x !== 90)
      throw Error("Viewer did not follow the gesture");
    await wait(
      "viewer swipe",
      () => $(".pane img")?.naturalWidth === 9984 && !$(".previous-photo"),
    );
    await key("Escape");
    const gridX = $(".grid").getBoundingClientRect().x;
    $(".grid").dispatchEvent(
      new WheelEvent("wheel", { deltaX: 90, bubbles: true, cancelable: true }),
    );
    if ($(".grid .track").getBoundingClientRect().x !== gridX - 90)
      throw Error("Grid did not follow the gesture");
    await wait("second page", () => $(".tile")?.title === "DSC00010.JPG");
    await key("1");
    await key(" ");
    await wait(
      "preview before deletion",
      () => $(".viewer strong")?.textContent === "DSC00010.JPG",
    );
    await key("Delete");
    await wait(
      "confirmation",
      () => document.querySelectorAll("dialog label b")[1]?.textContent === "2",
    );
    $("dialog .actions .danger").click();
    await wait(
      "preview after recycling",
      () =>
        $(".viewer strong")?.textContent === "DSC00011.JPG" &&
        $(".pane img")?.naturalWidth > 0,
    );
    await key("Escape");
    await wait("recycling", () => $(".hole"));
    await report("passed");
  } catch (e) {
    await report(String(e));
  }
})();
