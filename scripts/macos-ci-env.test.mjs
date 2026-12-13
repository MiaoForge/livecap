import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

function run(minimumSystemVersion) {
  const cwd = mkdtempSync(join(tmpdir(), "macos-ci-"));
  try {
    mkdirSync(join(cwd, "scripts"));
    mkdirSync(join(cwd, "src-tauri"));
    const script = "scripts/macos-ci-env.mjs";
    copyFileSync(script, join(cwd, script));
    writeFileSync(
      join(cwd, "src-tauri/tauri.conf.json"),
      JSON.stringify({ bundle: { macOS: { minimumSystemVersion } } }),
    );
    return spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it("tracks the Tauri minimum without changing the release profile", () => {
  const result = run("14.2.1");
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split(/\r?\n/)).toEqual([
    "MACOSX_DEPLOYMENT_TARGET=14.2.1",
    "CARGO_PROFILE_DEV_DEBUG=0",
  ]);
});

it("rejects extra environment lines before exporting anything", () => {
  const result = run("13.0\nOTHER=value");
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
});
