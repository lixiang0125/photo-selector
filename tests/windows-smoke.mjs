// Run only on the disposable Windows runner, against the packaged frontend and Rust IPC.
import { expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
execFileSync(
  "cargo",
  [
    "run",
    "--release",
    "--features",
    "tauri/custom-protocol",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--example",
    "smoke",
    "--",
    root,
    "--loopback",
  ],
  { stdio: "inherit" },
);
expect(readdirSync(root)).toHaveLength(50);
for (const n of ["00002", "00010"])
  for (const ext of ["JPG", "ARW"])
    expect(existsSync(join(root, "DSC" + n + "." + ext))).toBe(false);
