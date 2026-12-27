// Run only on the disposable Windows runner, against the packaged frontend and Rust IPC.
import { chromium, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
if (process.platform !== "win32" || !process.env.GITHUB_ACTIONS)
  throw new Error("Requires Windows CI");
const root = join(mkdtempSync(join(tmpdir(), "selector-")), "Samples");
execFileSync(
  "cargo",
  [
    "run",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--example",
    "fixtures",
    "--",
    root,
  ],
  { stdio: "inherit" },
);
const proc = spawn(
  resolve("src-tauri/target/release/photo-selector.exe"),
  [root],
  {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9551",
    },
    stdio: "inherit",
  },
);
proc.on("exit", (code) => console.log("Photo Selector exit", code));
let browser;
try {
  for (let i = 0; i < 60 && !browser; i++) {
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:9551", {
        timeout: 2000,
      });
    } catch (e) {
      if (proc.exitCode !== null || i === 59) throw e;
      await delay(500);
    }
  }
  if (!browser) throw new Error("WebView2 connection failed");
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] ?? (await ctx.waitForEvent("page"));
  await expect(page.locator(".frame img")).toHaveCount(9, { timeout: 20000 });
  const dims = await page
    .locator(".frame img")
    .evaluateAll((imgs) =>
      imgs.slice(0, 3).map((i) => [i.naturalWidth, i.naturalHeight]),
    );
  console.log("Decoded dimensions", dims);
  expect(dims).toEqual([
    [1248, 832],
    [832, 1248],
    [832, 1248],
  ]);
  await page.keyboard.press("2");
  await page.keyboard.press("Space");
  await page.getByText("100%").click();
  await expect(page.locator(".pane img")).toHaveJSProperty(
    "naturalHeight",
    9984,
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".frame img")).toHaveCount(9);
  await page.keyboard.press("1");
  await page.keyboard.press("Delete");
  await expect(page.getByText("共 4 个文件")).toBeVisible();
  await page.getByText("确认移入回收站").click();
  await expect(page.locator(".hole")).toHaveCount(1, { timeout: 15000 });
  expect(readdirSync(root)).toHaveLength(50);
  for (const n of ["00002", "00010"])
    for (const ext of ["JPG", "ARW"])
      expect(existsSync(join(root, "DSC" + n + "." + ext))).toBe(false);
} finally {
  await browser?.close();
  proc.kill();
}
