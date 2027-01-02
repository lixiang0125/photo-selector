import { expect, test } from "@playwright/test";
test("create a library, share one album, stop and open locally", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    let root = "";
    const albums: { name: string; path: string; shared: boolean }[] = [];
    w.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any) => {
        if (cmd === "plugin:dialog|open") return "/Pictures";
        if (cmd === "open_folder") {
          w.opened = args;
          return { root: args.root, errors: [], orphan: 0, photos: [] };
        }
        if (cmd !== "manage_library") return;
        const { request: r } = args;
        if (r.action === "select") root = r.path + "/" + r.name;
        if (r.action === "create")
          albums.push({
            name: r.name,
            path: root + "/" + r.name,
            shared: false,
          });
        if (r.action === "share")
          albums.find((a) => a.name === r.name)!.shared = r.enabled;
        if (r.action === "stop") albums.forEach((a) => (a.shared = false));
        const sharing = albums.some((a) => a.shared);
        return {
          root,
          albums,
          sharing,
          addresses: sharing ? ["http://192.168.1.12:8765"] : [],
          code: sharing ? "0123456789ab" : null,
        };
      },
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.goto("/");
  const menu = page.getByRole("navigation");
  await menu.getByRole("button", { name: "展开菜单" }).click();
  await menu.getByRole("button", { name: "照片收藏" }).click();
  await expect(menu.getByRole("button", { name: "照片收藏" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator("dialog")).not.toBeVisible();
  const choose = (await page.getByText("选择已有文件夹").boundingBox())!;
  const create = page.getByText("新建照片库");
  const box = (await create.boundingBox())!;
  expect(box.y).toBe(choose.y);
  expect(box.x - choose.x - choose.width).toBeGreaterThanOrEqual(12);
  await create.click();
  await page.getByPlaceholder("照片库名称").fill("照片");
  await page.getByText("选择存放位置").click();
  await expect(page.getByText("/Pictures/照片")).toBeVisible();
  for (const album of ["旅行", "家庭"]) {
    await page.getByText("新建相册").click();
    await page.getByPlaceholder("相册名称").fill(album);
    await page.getByRole("button", { name: "创建" }).click();
  }
  const travel = page.getByRole("switch", { name: "共享 旅行" });
  await expect(travel).not.toBeChecked();
  await travel.click();
  await expect(travel).toBeChecked();
  await expect(
    page.getByRole("switch", { name: "共享 家庭" }),
  ).not.toBeChecked();
  await expect(page.getByText("http://192.168.1.12:8765")).toBeVisible();
  await expect(page.getByText("0123456789ab")).toBeVisible();
  await page.getByText("全部关闭").click();
  await expect(travel).not.toBeChecked();
  await expect(page.locator(".lanLink")).toHaveCount(0);
  await page.getByRole("button", { name: "旅行", exact: true }).click();
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect(menu.getByRole("button", { name: "照片选择" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(await page.evaluate(() => (window as any).opened)).toEqual({
    root: "/Pictures/照片/旅行",
    recursive: false,
  });
});
