import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => 1,
      convertFileSrc: (id: string) => "/fixture/" + id,
      invoke: async (cmd: string, args: any) => {
        switch (cmd) {
          case "plugin:dialog|open":
            return "/Photos";
          case "manage_library":
            return {
              root: "/Photos",
              albums: [],
              addresses: [],
              code: null,
              sharing: false,
            };
          case "open_folder":
            return {
              root: "/Photos",
              errors: [],
              orphan: 0,
              photos: Array.from({ length: 23 }, (_, i) => ({
                id: String(i),
                name: "DSC" + i + ".JPG",
                paired: i !== 4,
                bytes: 40000000,
                conflict: false,
              })),
            };
          case "photo_metadata":
            return args.id === "1"
              ? {
                  camera: "Example Camera",
                  lens: "24-70mm F2.8",
                  focal: 50,
                  equivalent: 75,
                  iso: 800,
                  aperture: 2.8,
                  seconds: 1 / 500,
                  bias: -1 / 3,
                }
              : {};
          case "session":
            return args.data
              ? localStorage.setItem("saved", args.data)
              : localStorage.getItem("saved");
          case "process":
            w.done = args.ids;
            return w.processResult ?? { done: args.ids };
        }
      },
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.route("**/fixture/**", (r) => {
    const i = Number(r.request().url().split("/")[4]);
    const [w, h] = i % 2 ? [400, 600] : [600, 400];
    return r.fulfill({
      contentType: "image/svg+xml",
      body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        w +
        '" height="' +
        h +
        '"><rect width="100%" height="100%" fill="#466057"/></svg>',
    });
  });
  await page.goto("/");
  await page.getByText("打开文件夹").click();
  await expect(page.locator(".frame img")).toHaveCount(9);
  await expect(page.locator(".frame img").first()).toHaveCSS(
    "object-fit",
    "contain",
  );
});

test("keyboard review, mixed orientations, confirmation, stable paging and restoration", async ({
  page,
}) => {
  const press = (key: string) => page.keyboard.press(key);
  await press("2");
  await press("ArrowRight");
  await press("4");
  await expect(page.locator(".selection span")).toHaveText("已标记 2 张");
  await page.reload();
  await expect(page.locator(".selection span")).toHaveText("已标记 2 张");
  await expect(page.locator(".pager b")).toHaveText("2 / 3");
  await page.getByText("复核 2").click();
  await expect(page.locator(".tile")).toHaveCount(2);
  await page.locator(".tile").first().dblclick();
  await expect(page.locator(".viewer")).toBeVisible();
  const exif = page.locator(".exif");
  await expect(exif).toHaveCount(0);
  await page.getByTitle("展开 EXIF (I)").click();
  for (const text of [
    "Example Camera",
    "24-70mm F2.8",
    "50 mm · 等效 75 mm",
    "ISO 800",
    "ƒ/2.8",
    "1/500 s",
    "-0.33 EV",
    "400 × 600",
  ])
    await expect(exif).toContainText(text);
  await exif.getByRole("button").click();
  await expect(exif).toHaveCount(0);
  await press("ArrowRight");
  await expect(exif).toHaveCount(0);
  await press("i");
  await expect(exif).toContainText("600 × 400");
  await expect(exif).toContainText("无拍摄参数");
  await expect(exif).not.toContainText("Example Camera");
  await press("ArrowLeft");
  await page.getByText("100%").click();
  await expect(exif).toContainText("ISO 800");
  await expect(page.locator(".pane")).toHaveClass(/zoom/);
  await press("Escape");
  await press("Delete");
  await expect(page.getByText("共 4 个文件")).toBeVisible();
  await press("Escape");
  await expect(page.locator("dialog")).not.toBeVisible();
  await press("Delete");
  await page.getByText("确认移入回收站").click();
  await expect(page.locator(".hole")).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).done)).toEqual(["1", "12"]);
  await press("ArrowRight");
  await expect(page.locator(".tile")).toHaveCount(5);
  await page.getByTitle("设置").click();
  await page.locator("select").selectOption("en");
  await expect(page.getByText("Preferences")).toBeVisible();
  await press("Escape");
  await press("1");
  await press("Delete");
  await expect(page.getByText("Move 1 photo to trash?")).toBeVisible();
  await press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByText("1 marked")).toBeVisible();
  await press("Space");
  await expect(exif).toBeVisible();
  await exif.getByTitle("Collapse EXIF (I)").click();
  await page.reload();
  await expect(page.getByText("1 marked")).toBeVisible();
  await press("Space");
  await expect(page.getByTitle("Expand EXIF (I)")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(exif).toHaveCount(0);
});

test("deleting other photos keeps the current full-size photo and zoom", async ({
  page,
}) => {
  await page.keyboard.press("1");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  const title = page.locator(".viewer strong");
  await expect(title).toHaveText("DSC1.JPG");
  await page.getByText("100%").click();
  await page.keyboard.press("Delete");
  await page.getByText("确认移入回收站").click();
  await expect(page.locator(".hole")).toHaveCount(1);
  await expect(title).toHaveText("DSC1.JPG");
  await expect(page.locator(".pane.zoom")).toBeVisible();
  await expect(page.locator(".viewer .prev")).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText("DSC2.JPG");
});

test("deleting the current batch skips removed photos across pages and keeps the grid aligned", async ({
  page,
}) => {
  for (const k of ["ArrowRight", "1", "2", "ArrowLeft", "9", "Space"])
    await page.keyboard.press(k);
  const title = page.locator(".viewer strong");
  await expect(title).toHaveText("DSC8.JPG");
  await page.keyboard.press("Delete");
  await page.getByText("确认移入回收站").click();
  await expect(title).toHaveText("DSC11.JPG");
  await expect(page.locator(".pager b")).toHaveText("2 / 3");
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText("DSC7.JPG");
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText("DSC11.JPG");
  await page.keyboard.press("Escape");
  await expect(page.locator(".hole")).toHaveCount(2);
  await page.keyboard.press("Space");
  await expect(title).toHaveText("DSC11.JPG");
});

test("deleting at the end of review falls back to the last survivor and closes only when empty", async ({
  page,
}) => {
  await page.keyboard.press("End");
  await page.keyboard.press("5");
  await page.getByText("复核 1").click();
  await page.keyboard.press("Space");
  const title = page.locator(".viewer strong");
  await expect(title).toHaveText("DSC22.JPG");
  await page.keyboard.press("Delete");
  await page.getByText("确认移入回收站").click();
  await expect(title).toHaveText("DSC21.JPG");
  await expect(page.locator(".viewer .next")).toBeDisabled();
  await page.keyboard.press("Escape");
  for (const k of [
    "ControlOrMeta+a",
    "ArrowLeft",
    "ControlOrMeta+a",
    "ArrowLeft",
    "ControlOrMeta+a",
    "Space",
    "Delete",
  ])
    await page.keyboard.press(k);
  await page.getByText("确认移入回收站").click();
  await expect(page.locator(".viewer")).toHaveCount(0);
  await expect(page.getByText("没有可预览的照片")).toBeVisible();
});

test("partial deletion advances only past confirmed removals", async ({
  page,
}) => {
  await page.evaluate(() => {
    (window as any).processResult = { done: ["0"], error: "fixture error" };
  });
  for (const k of ["2", "1", "Space", "Delete"]) await page.keyboard.press(k);
  await page.getByText("确认移入回收站").click();
  await expect(page.locator("dialog")).toContainText("fixture error");
  await page.keyboard.press("Escape");
  await expect(page.locator(".viewer strong")).toHaveText("DSC1.JPG");
  await expect(page.locator(".viewer .danger")).toBeVisible();
});

test("wheel paging ignores inertia and pauses in the viewer", async ({
  page,
}) => {
  const pager = page.locator(".pager b");
  const wheel = (deltas: number[][]) =>
    page.locator(".grid").evaluate((grid, events) => {
      for (const [deltaX, deltaY] of events)
        grid.dispatchEvent(
          new WheelEvent("wheel", {
            deltaX,
            deltaY,
            bubbles: true,
            cancelable: true,
          }),
        );
    }, deltas);
  await wheel([
    [20, 1],
    [35, 0],
    [120, 1],
    [80, 0],
  ]);
  await expect(pager).toHaveText("2 / 3");
  await wheel([[0, -90]]);
  await expect(pager).toHaveText("1 / 3");
  await page.mouse.move(210, 150);
  await page.mouse.wheel(0, 100);
  await expect(pager).toHaveText("2 / 3");
  await page.locator(".tile").first().dblclick();
  await expect(page.locator(".viewer")).toBeVisible();
  await wheel([[-100, 0]]);
  await page.keyboard.press("Escape");
  await expect(pager).toHaveText("2 / 3");
});

test("dragging in four directions preserves marks and respects page bounds", async ({
  page,
}) => {
  const drag = async (dx: number, dy: number, n: number) => {
    await page.mouse.move(220, 180);
    await page.mouse.down();
    await page.mouse.move(220 + dx, 180 + dy, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator(".pager b")).toHaveText(n + " / 3");
  };
  await drag(90, 0, 1);
  await drag(-24, 0, 1);
  await expect(page.locator(".marked")).toHaveCount(0);
  await page.locator(".tile").first().click();
  await drag(-90, 0, 2);
  await drag(0, -90, 3);
  await drag(-90, 0, 3);
  await drag(90, 0, 2);
  await drag(0, 90, 1);
  await expect(page.locator(".selection span")).toHaveText("已标记 1 张");
  await expect(page.locator(".tile").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("touch swipe advances a page without selecting a photo", async ({
  page,
}) => {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 220, y: 200 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 220, y: 100 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(page.locator(".pager b")).toHaveText("2 / 3");
  await expect(page.locator(".selection span")).toHaveText("已标记 0 张");
});

test("trackpad contact holds position until release and ignores momentum", async ({
  page,
}) => {
  const grid = page.locator(".grid");
  const phase = (detail: string) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(new CustomEvent("scroll-phase", { detail })),
      detail,
    );
  const wheel = (deltaY: number) =>
    grid.dispatchEvent("wheel", { deltaY, bubbles: true, cancelable: true });
  const track = grid.locator(".track");
  await phase("contact");
  await wheel(90);
  await expect(track).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -90)");
  await wheel(-70);
  await phase("end");
  await wheel(200);
  await expect(track).toHaveCSS("transform", "none");
  await expect(page.locator(".pager b")).toHaveText("1 / 3");
  await phase("contact");
  await wheel(100);
  await phase("cancel");
  await expect(track).toHaveCSS("transform", "none");
  await expect(page.locator(".pager b")).toHaveText("1 / 3");
  await phase("contact");
  await wheel(110);
  await phase("end");
  await expect(page.locator(".pager b")).toHaveText("2 / 3");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await phase("contact");
  await wheel(100);
  await phase("end");
  await expect(page.locator(".pager b")).toHaveText("3 / 3");
  await phase("contact");
  await wheel(100);
  await phase("end");
  await expect(track).toHaveCSS("transform", "none");
  await expect(page.locator(".pager b")).toHaveText("3 / 3");
});

test("grid and viewer follow the pointer before release, including reversal", async ({
  page,
}) => {
  for (const viewer of [false, true]) {
    if (viewer) await page.locator(".tile").first().dblclick();
    const surface = page.locator(viewer ? ".stage" : ".grid");
    const current = surface.locator(viewer ? ".pane" : ".sheet").first();
    const neighbor = surface.locator(viewer ? ".neighbor" : ".sheet[inert]");
    const label = page.locator(viewer ? ".viewer strong" : ".pager b");
    const initial = viewer ? "DSC9.JPG" : "1 / 3";
    const start = (await current.boundingBox())!;
    await page.mouse.move(640, 340);
    await page.mouse.down();
    await page.mouse.move(520, 340);
    await expect
      .poll(async () => (await current.boundingBox())!.x)
      .toBe(start.x - 120);
    await expect
      .poll(async () => (await neighbor.boundingBox())!.x)
      .toBe(start.x + start.width - 120);
    await expect(label).toHaveText(initial);
    await page.mouse.move(640, 340);
    await page.mouse.up();
    await expect(label).toHaveText(initial);
    await expect(page.locator(".pane.zoom")).toHaveCount(0);
    await page.mouse.down();
    await page.mouse.move(440, 340);
    await expect
      .poll(async () => (await current.boundingBox())!.x)
      .toBe(start.x - 200);
    await expect(label).toHaveText(initial);
    await page.mouse.up();
    await expect(label).toHaveText(viewer ? "DSC10.JPG" : "2 / 3");
    await expect(neighbor).toHaveCount(0);
  }
});

test("two fast flicks advance twice in both grid and viewer", async ({
  page,
}) => {
  const flick = (selector: string, deltas: number[]) =>
    page.locator(selector).evaluate((el, values) => {
      for (const deltaX of values)
        el.dispatchEvent(
          new WheelEvent("wheel", { deltaX, bubbles: true, cancelable: true }),
        );
    }, deltas);
  for (const selector of [".grid", ".stage"]) {
    if (selector === ".stage") {
      await page.keyboard.press("Home");
      await page.locator(".tile").first().dblclick();
      await expect(page.locator(".pane img")).toBeVisible();
    }
    const result = page.locator(
      selector === ".grid" ? ".pager b" : ".viewer strong",
    );
    await flick(
      selector,
      [55, 95, 70, 30, 12, 4, 11, 28, 58, 80, 45, 21, 8, 3],
    );
    await expect(result).toHaveText(
      selector === ".grid" ? "3 / 3" : "DSC2.JPG",
    );
  }
  await expect(page.locator(".previous-photo")).toHaveCount(0);
  await page.mouse.move(640, 340);
  await page.mouse.wheel(0, 120);
  await page.locator(".pane").click();
  await expect(page.locator(".pane.zoom")).toBeVisible();
  await page.mouse.wheel(120, 0);
  await page.mouse.down();
  await page.mouse.move(430, 340, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".viewer strong")).toHaveText("DSC2.JPG");
  await expect(page.locator(".pane.zoom")).toBeVisible();
});

test("viewer slides, reverses and bounces at both ends of review", async ({
  page,
}) => {
  await page.keyboard.press("1");
  await page.keyboard.press("2");
  await page.getByText("复核 2").click();
  await page.locator(".tile").first().dblclick();
  const drag = async (dx: number) => {
    await page.mouse.move(640, 330);
    await page.mouse.down();
    await page.mouse.move(640 + dx, 330, { steps: 3 });
    await page.mouse.up();
  };
  const shift = (selector: string) =>
    page
      .locator(selector)
      .evaluate((el) =>
        el
          .getAnimations()
          .flatMap((a) =>
            (a.effect as KeyframeEffect).getKeyframes().map((k) => k.transform),
          ),
      );
  await drag(110);
  expect(await shift(".stage .track")).toContain("translateX(110px)");
  await drag(-110);
  await expect(page.locator(".viewer strong")).toHaveText("DSC1.JPG");

  await drag(-110);
  expect(await shift(".stage .track")).toContain("translateX(-110px)");
  await drag(110);
  await expect(page.locator(".viewer strong")).toHaveText("DSC0.JPG");
  await expect(page.locator(".previous-photo")).toHaveCount(0);
  await expect(page.locator(".loading")).toHaveCount(0);
  await expect(page.locator(".pane.zoom")).toHaveCount(0);
});

test("the left menu preserves selection and isolates collection shortcuts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 560 });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("2");
  const grid = page.locator(".grid");
  const before = await grid.boundingBox();
  const menu = page.getByRole("navigation");
  await menu.getByRole("button", { name: "展开菜单" }).click();
  await expect(menu).toHaveCSS("width", "228px");
  expect(await grid.boundingBox()).toEqual(before);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(menu.getByRole("button", { name: "展开菜单" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await menu.getByText("照片收藏").click();
  await expect(grid).toHaveCount(0);
  await page.getByText("新建相册").click();
  const input = page.getByPlaceholder("相册名称");
  await input.pressSequentially("2027 f");
  await input.press("Backspace");
  await expect(input).toHaveValue("2027 ");
  await expect(page.locator("dialog")).not.toBeVisible();
  await menu.getByText("照片选择").click();
  await expect(page.locator(".pager b")).toHaveText("2 / 3");
  await expect(page.locator(".tile.marked")).toHaveAttribute(
    "title",
    "DSC10.JPG",
  );
  await expect(page.locator(".frame img")).toHaveCount(9);
  await menu.getByRole("button", { name: "展开菜单" }).click();
  await page.mouse.click(650, 300);
  await expect(menu.getByRole("button", { name: "展开菜单" })).toBeVisible();
  await expect(page.locator(".tile.marked")).toHaveCount(1);
});

test("preview light lifts dark tones, preserves highlights and follows each photo only until close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 560 });
  await page.route("**/fixture/**/0?nocache", (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="300" height="400" fill="#202020"/><rect x="300" width="300" height="400" fill="#ededed"/></svg>',
    }),
  );
  const sample = async () => {
    const png = await page.screenshot({
      clip: { x: 380, y: 280, width: 80, height: 2 },
    });
    return page.evaluate(
      async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        return [
          ctx.getImageData(5, 0, 1, 1).data[0],
          ctx.getImageData(75, 0, 1, 1).data[0],
        ];
      },
      "data:image/png;base64," + png.toString("base64"),
    );
  };
  await page.locator(".tile").first().dblclick();
  const toggle = page.getByTitle("调光", { exact: true });
  const ev = page.getByRole("slider", { name: "曝光" });
  const shadows = page.getByRole("slider", { name: "阴影" });
  await toggle.click();
  await expect(page.getByText("100%")).toBeEnabled();
  const initial = await sample();
  expect(initial).toEqual([32, 237]);
  await shadows.fill("-100");
  expect((await sample())[0]).toBeLessThan(initial[0]);
  await shadows.press("End");
  await expect(shadows).toHaveValue("100");
  const lifted = await sample();
  expect(lifted[0]).toBeGreaterThan(60);
  expect(Math.abs(lifted[1] - initial[1])).toBeLessThanOrEqual(2);
  await ev.fill("1");
  await ev.press("ArrowRight");
  await expect(ev).toHaveValue("1.1");
  await expect(page.locator(".viewer strong")).toHaveText("DSC0.JPG");
  expect((await sample())[0]).toBeGreaterThan(lifted[0]);
  await page.getByText("100%").click();
  await expect(page.locator(".pane.zoom")).toHaveCount(1);
  await toggle.click();
  await expect(shadows).toHaveCount(0);
  expect((await sample())[0]).toBeGreaterThan(lifted[0]);
  await page.keyboard.press("ArrowRight");
  await toggle.click();
  await expect(shadows).toHaveValue("0");
  await expect(ev).toHaveValue("0");
  await page.keyboard.press("ArrowLeft");
  await expect(ev).toHaveValue("1.1");
  await expect(shadows).toHaveValue("100");
  await page.getByTitle("重置调光").click();
  await expect(ev).toHaveValue("0");
  await expect(shadows).toHaveValue("0");
  await expect(page.locator(".previous-photo")).toHaveCount(0);
  expect(await sample()).toEqual(initial);
  await ev.fill("2");
  await page.keyboard.press("Escape");
  await page.locator(".tile").first().dblclick();
  await toggle.click();
  await expect(ev).toHaveValue("0");
});
