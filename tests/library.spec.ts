import { expect, test } from "@playwright/test";
test("add folders across drives, share one branch and browse in place", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;

    let albums: {
      name: string;
      path: string;
      relative: string;
      parent: string;
      shared: boolean;
    }[] = [];
    w.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      convertFileSrc: (id: string) => "/fixture/" + id,
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any) => {
        if (cmd === "plugin:dialog|open")
          return args.options.multiple
            ? ["/Pictures/旅行", "/Volumes/Drive/家庭"]
            : "/Pictures";
        if (cmd === "open_folder") {
          w.opened = args;
          return { root: args.root, errors: [], orphan: 0, photos: [] };
        }
        if (cmd === "share_photos") {
          w.sharedPhoto = args;
          if (args.ids.includes("2")) throw "文件已变化";
          return;
        }
        if (cmd === "photo_metadata") return { camera: "Test camera" };
        if (cmd === "browse_album") {
          const key = args.relative;
          return {
            root: albums.find((a) => a.relative === key)!.path,
            folders: albums.filter((a) => a.parent === key).map((a) => a.name),
            errors: [],
            orphan: 0,
            photos: Array.from(
              { length: key.endsWith("夏天") ? 6 : key === "r1" ? 1 : 0 },
              (_, i) => ({ id: String(i), name: "DSC0" + i + ".JPG" }),
            ),
          };
        }
        if (cmd !== "manage_library") return;
        const { request: r } = args;
        if (r.action === "add" || r.action === "new") {
          for (const path of r.paths ?? [r.path + "/" + r.name]) {
            if (!albums.some((a) => a.path === path))
              albums.push({
                name: path.split("/").pop(),
                path,
                relative: "r" + albums.length,
                parent: "",
                shared: false,
              });
          }
        }
        if (r.action === "remove")
          albums = albums.filter(
            (a) =>
              a.relative !== r.name && !a.relative.startsWith(r.name + "/"),
          );
        if (r.action === "create")
          albums.push({
            name: r.name,
            path:
              albums.find((a) => a.relative === r.parent)!.path + "/" + r.name,
            relative: r.parent + "/" + r.name,
            parent: r.parent,
            shared: false,
          });
        if (r.action === "share")
          albums.find((a) => a.relative === r.name)!.shared = r.enabled;
        if (r.action === "stop") albums.forEach((a) => (a.shared = false));
        const sharing = albums.some((a) => a.shared);
        const tree = (parent: string): unknown[] =>
          albums
            .filter((a) => a.parent === parent)
            .map((a) => ({
              ...a,
              branch: albums.some((b) => b.parent === a.relative),
              children: args.expanded?.includes(a.relative)
                ? tree(a.relative)
                : [],
            }));
        return {
          albums: tree(""),
          sharing,
          addresses: sharing ? ["http://192.168.1.12:8765"] : [],
          code: sharing ? "0123456789ab" : null,
        };
      },
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.route("**/fixture/**", (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="100%" height="100%" fill="#466057"/></svg>',
    }),
  );
  await page.goto("/");
  const menu = page.getByRole("navigation");
  await menu.getByRole("button", { name: "展开菜单" }).click();
  await menu.getByRole("button", { name: "照片收藏" }).click();
  await expect(menu.getByRole("button", { name: "照片收藏" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator("dialog")).not.toBeVisible();
  const choose = (await page.getByText("添加相册").boundingBox())!;
  const create = page.getByText("新建相册");
  const box = (await create.boundingBox())!;
  expect(box.y).toBe(choose.y);
  expect(box.x - choose.x - choose.width).toBeGreaterThanOrEqual(12);
  await page.getByText("添加相册").click();
  await expect(page.getByText("/Pictures/旅行")).toBeVisible();
  await expect(page.getByText("/Volumes/Drive/家庭")).toBeVisible();
  await create.click();
  await page.getByPlaceholder("相册名称").fill("临时");
  await page.getByText("选择存放位置").click();
  await page.getByRole("button", { name: "从照片库移除 临时" }).click();
  await page.getByText("移除", { exact: true }).click();
  await expect(page.locator(".albumOpen")).toHaveCount(2);
  for (const parent of ["旅行", "家庭"]) {
    await page
      .getByRole("button", { name: "在 " + parent + " 中新建相册" })
      .click();
    await page.getByPlaceholder("相册名称").fill("夏天");
    await page.getByRole("button", { name: "创建" }).click();
  }
  const child = page.getByRole("switch", { name: "共享 旅行/夏天" });
  await child.click();
  await expect(child).toBeChecked();
  await expect(
    page.getByRole("switch", { name: "共享 家庭/夏天" }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "收起 旅行" }).click();
  await expect(child).toHaveCount(0);
  await page.getByRole("button", { name: "展开 旅行" }).click();
  await expect(child).toBeChecked();
  const travel = page.getByRole("switch", { name: "共享 旅行", exact: true });
  await expect(travel).not.toBeChecked();
  await travel.click();
  await expect(travel).toBeChecked();
  await expect(
    page.getByRole("switch", { name: "共享 家庭", exact: true }),
  ).not.toBeChecked();
  await expect(page.getByText("http://192.168.1.12:8765")).toBeVisible();
  await expect(page.getByText("0123456789ab")).toBeVisible();
  await page.getByText("全部关闭").click();
  await expect(travel).not.toBeChecked();
  await expect(page.locator(".lanLink")).toHaveCount(0);
  await child
    .locator("..")
    .getByRole("button", { name: "夏天", exact: true })
    .click();
  await expect(page.locator(".browsePhotos button")).toHaveCount(6);
  await expect(menu.getByRole("button", { name: "照片收藏" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const photos = page.locator(".browsePhotos button");
  const batch = page.locator(".batchBar");
  const send = batch.getByRole("button", { name: "分享" });
  await page.getByText("多选").click();
  await expect(send).toBeDisabled();
  await photos.nth(4).click();
  await photos.nth(0).click();
  await expect(batch).toContainText("已选 2 张");
  await expect(page.locator(".viewer")).toHaveCount(0);
  await send.click();
  expect(await page.evaluate(() => (window as any).sharedPhoto.ids)).toEqual([
    "0",
    "4",
  ]);
  await photos.nth(0).click();
  await expect(photos.nth(0)).toHaveAttribute("aria-pressed", "false");
  await batch.getByText("全选").click();
  await expect(batch).toContainText("已选 6 张");
  await send.click();
  await expect(page.getByRole("alert")).toHaveText("文件已变化");
  await batch.getByText("取消全选").click();
  await expect(send).toBeDisabled();
  await batch.getByText("取消", { exact: true }).click();
  await photos.nth(1).click({ modifiers: ["ControlOrMeta"] });
  await expect(batch).toContainText("已选 1 张");
  await photos.nth(3).click({ modifiers: ["Shift"] });
  await expect(batch).toContainText("已选 3 张");
  await page.keyboard.press("Escape");
  await expect(batch).toHaveCount(0);
  await page.getByText("DSC00.JPG").click();
  await expect(page.locator(".viewer .pane img").first()).toBeVisible();
  await expect(page.locator(".viewer kbd")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".viewer header strong")).toHaveText("DSC01.JPG");
  await page.getByTitle("调光", { exact: true }).click();
  const exposure = page.getByRole("slider", { name: "曝光" });
  await exposure.fill("1.5");
  await exposure.press("ArrowLeft");
  await expect(exposure).toHaveValue("1.4");
  await expect(page.locator(".viewer header strong")).toHaveText("DSC01.JPG");
  const share = page.getByRole("button", { name: "分享", exact: true });
  await share.click();
  const payload = await page.evaluate(() => (window as any).sharedPhoto);
  expect(payload.ids).toEqual(["1"]);
  expect(payload.anchor).toHaveLength(4);
  expect(payload.anchor.every((v: number) => v > 0 && v < 1)).toBe(true);
  await page.keyboard.press("ArrowRight");
  await share.click();
  await expect(page.getByRole("alert")).toHaveText("文件已变化");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("alert")).toHaveCount(0);
  const viewer = page.locator(".collectionViewer");
  const pick = viewer.locator(".previewPick");
  const swipe = async (delta: number, name: string) => {
    await page.mouse.move(500, 320);
    await page.mouse.down();
    await page.mouse.move(500 + delta, 320, { steps: 6 });
    await page.mouse.up();
    await expect(viewer.locator("header strong")).toHaveText(name);
    await expect(viewer.locator(".neighbor")).toHaveCount(0);
  };
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await swipe(300, "DSC00.JPG");
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await pick.click();
  await swipe(-300, "DSC01.JPG");
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await swipe(-300, "DSC02.JPG");
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await viewer.getByRole("button", { name: "分享已选 · 2" }).click();
  expect(await page.evaluate(() => (window as any).sharedPhoto.ids)).toEqual([
    "0",
    "1",
  ]);
  await page.keyboard.press("Escape");
  await expect(batch).toContainText("已选 2 张");
  await expect(photos.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(photos.nth(1)).toHaveAttribute("aria-pressed", "true");
  await photos.nth(4).click();
  await batch.getByText("预览").click();
  await expect(viewer.locator("header strong")).toHaveText("DSC04.JPG");
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(batch).toContainText("已选 2 张");
  await expect(photos.nth(4)).toHaveAttribute("aria-pressed", "false");
  await batch.getByText("取消", { exact: true }).click();
  await page.locator(".albumPath").getByText("旅行").click();
  await expect(page.locator(".browseFolders button")).toHaveText("夏天");
  await expect(page.locator(".browsePhotos button")).toHaveCount(0);
  await page.getByTitle("返回照片库").click();
  await expect(child).toBeVisible();
  await page.getByRole("button", { name: "家庭", exact: true }).click();
  await expect(page.locator(".browsePhotos button")).toHaveCount(1);
  await page.locator(".albumPath").getByText("照片库").click();
  await page.getByRole("button", { name: "旅行", exact: true }).click();
  await page.locator(".browseFolders").getByText("夏天").click();
  expect(await page.evaluate(() => (window as any).opened)).toBeUndefined();
  await page.getByText("开始筛选").click();
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect(menu.getByRole("button", { name: "照片选择" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(await page.evaluate(() => (window as any).opened)).toEqual({
    root: "/Pictures/旅行/夏天",
    recursive: false,
  });
});

test("startup focus stays quiet until keyboard navigation", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => 1,
      invoke: async () => undefined,
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.goto("/");
  const toggle = page.locator(".sidebarTop button");
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveCSS("outline-style", "none");
  await expect(page.locator("#destinations [aria-current]")).toHaveText(
    "照片选择",
  );
  await page.keyboard.press("Tab");
  const next = page.locator("#destinations button").first();
  await expect(next).toBeFocused();
  await expect(next).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toHaveCSS("outline-style", "solid");
  await page.reload();
  await toggle.focus();
  await expect(toggle).toHaveCSS("outline-style", "none");
});
