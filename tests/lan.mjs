// Run after a release build. This worker is restricted to a random loopback port.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  mkdtempSync,
  writeFileSync,
  statSync,
  mkdirSync,
  renameSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "selector-lan-"));
const album = "旅行 & City";
const path = join(root, album);
const code = "001122aabbcc";
const browser = await chromium.launch({ channel: "chrome" });
const worker = spawn("./src-tauri/target/release/photo-selector", [
  "--lan-worker",
  "--loopback",
]);
const closed = once(worker, "close");
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  mkdirSync(path);
  mkdirSync(join(root, "private"));
  mkdirSync(join(path, "nested"));
  const jpg = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 800;
    return c.toDataURL("image/jpeg").split(",")[1];
  });
  writeFileSync(join(path, "a 1.JPG"), Buffer.from(jpg, "base64"));
  writeFileSync(join(path, "A 1.ARW"), "raw fixture");
  writeFileSync(join(path, ".hidden.jpg"), "hidden");
  writeFileSync(join(path, "notes.txt"), "notes");
  mkdirSync(join(path, "同名"));
  mkdirSync(join(root, "private", "同名"));
  writeFileSync(join(path, "同名", "child.ARW"), "child");
  const identity = (dir) => {
    const m = statSync(dir, { bigint: true });
    return process.platform === "win32"
      ? String(m.birthtimeNs / 100n + 116444736000000000n)
      : [m.dev, m.ino, m.birthtimeNs].join("-");
  };
  const output = createInterface({ input: worker.stdout });
  const line = once(output, "line");
  worker.stdin.write(
    JSON.stringify({
      config: {
        roots: { r1: path, r2: join(root, "private") },
        shared: {
          r1: identity(path),
          "r1/同名": identity(join(path, "同名")),
          "r2/同名": identity(join(root, "private", "同名")),
        },
      },
      language: "zh-CN",
      code,
    }) + "\n",
  );
  const [base] = JSON.parse((await line)[0]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:/);
  await page.goto(base);
  assert.equal(await page.locator(".album").count(), 0);
  await page.locator("input").fill(code);
  await page.locator("button").click();
  await page.locator("summary .album").waitFor({ timeout: 4000 });
  assert.equal(await page.locator(".album").count(), 3);
  assert.ok(!(await page.locator("main").innerHTML()).includes("private"));
  assert.ok((await page.locator("summary .album").innerText()).includes(album));
  const sub = page.locator("details ul .album");
  await sub.click();
  assert.equal(await page.locator("article span").innerText(), "child.ARW");
  await page.locator("header a").click();
  await page.locator("summary .album").click();
  assert.equal(await page.locator("article").count(), 1);
  assert.equal(await page.locator("article [download]").count(), 2);
  const [first, second] = await page
    .locator("article [download]")
    .evaluateAll((links) =>
      links.map((link) => link.getBoundingClientRect().toJSON()),
    );
  assert.ok(
    first.height >= 44 && second.height >= 44 && second.top - first.bottom >= 8,
  );
  await page.waitForFunction(
    () => document.querySelector(".photo img")?.naturalWidth > 0,
  );
  await page.locator(".photo").click();
  await page.waitForFunction(
    () => document.querySelector("dialog img").naturalWidth === 1200,
  );
  await page.keyboard.press("Escape");
  for (const link of await page.locator("article [download]").all()) {
    const download = page.waitForEvent("download");
    await link.click();
    const file = await download;
    assert.deepEqual(
      readFileSync(await file.path()),
      readFileSync(join(path, file.suggestedFilename())),
    );
  }
  const url = page.url();
  for (const suffix of [
    "download/notes.txt",
    "download/.hidden.jpg",
    "nested/",
    "download/nested%2Ftest.jpg",
    "../private/",
  ]) {
    assert.equal(
      (await page.request.get(new URL(suffix, url).href)).status(),
      404,
    );
  }
  assert.equal((await page.request.post(url)).status(), 405);
  renameSync(path, path + "-old");
  mkdirSync(path);
  assert.equal((await page.request.get(url)).status(), 404);
  worker.stdin.end();
  assert.equal((await closed)[0], 0);
  await assert.rejects(fetch(base));
  console.log(
    "LAN browser, paired downloads, isolation and parent disconnect passed",
  );
} finally {
  worker.kill();
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
