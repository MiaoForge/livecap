import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  isNewer,
  prepareRelease,
  publish,
  stage,
  versionFor,
} from "./release.mjs";

const env = {
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_REPOSITORY: "owner/repo",
  GITHUB_SHA: "abc",
};
const tag = "v0.2.0-rc2";
const exe = "Livecap_0.2.0-rc.2_x64-setup.exe";
const archive = "Livecap.app.tar.gz";
const dmg = "Livecap_0.2.0-rc.2_aarch64.dmg";
const appImage = "Livecap_0.2.0-rc.2_amd64.AppImage";
const arch = "livecap-0.2.0rc2-1-x86_64.pkg.tar.zst";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
let root, directory, notes;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "livecap-release-"));
  directory = join(root, "assets");
  notes = join(root, "notes.md");
  writeFileSync(notes, "Release notes");
  for (const [folder, file] of [
    ["nsis", exe],
    ["macos", archive],
    ["dmg", dmg],
  ]) {
    mkdirSync(join(root, folder));
    writeFileSync(join(root, folder, file), "package");
    if (file !== dmg)
      writeFileSync(join(root, folder, file + ".sig"), file + "-signature\n");
  }
  stage(root, directory, false);
  stage(root, directory, true);
  for (const name of [appImage, arch])
    writeFileSync(join(directory, name), "package");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("sorts RC numbers numerically and stable versions above RCs", () => {
  expect(versionFor(tag)).toBe("0.2.0-rc.2");
  expect(versionFor("v1.0.0")).toBe("1.0.0");
  for (const invalid of ["v1.0.0-rc0", "v1.0.0-rc01", "v01.0.0", "v1.0.0-beta"])
    expect(() => versionFor(invalid)).toThrow();
  expect(isNewer("0.2.0-rc.10", "0.2.0-rc.9")).toBe(true);
  expect(isNewer("0.2.0", "0.2.0-rc.10")).toBe(true);
  expect(isNewer("0.2.0-rc.10", "0.2.0")).toBe(false);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect(isNewer("0.3.0-rc.1", "0.2.0")).toBe(true);
  expect(() => isNewer("1.0.0", "broken")).toThrow();
});

it("reuses dist only after standalone checks built it", () => {
  for (const ci of ["", "123"]) {
    execFileSync(process.execPath, ["scripts/release.mjs", "configure"], {
      env: {
        ...process.env,
        ...env,
        GITHUB_REF_NAME: tag,
        MAIN_CI: ci,
        RUNNER_TEMP: root,
        UPDATER_PUBLIC_KEY: "test",
      },
    });
    const config = read(join(root, "livecap-release.json"));
    expect(config.version).toBe("0.2.0-rc.2");
    expect(config.build?.beforeBuildCommand).toBe(ci ? undefined : null);
    expect(config.plugins.updater.endpoints).toEqual([
      "https://github.com/owner/repo/releases/download/updates/latest.json",
    ]);
  }
});

it("publishes both signed platforms before updating the channel", () => {
  const run = vi.fn().mockReturnValueOnce("");
  publish(directory, tag, notes, env, run);
  const [, version, feed] = run.mock.calls;
  expect(version.slice(0, 3)).toEqual(["release", "create", tag]);
  expect(version).toContain("--prerelease");
  for (const name of [
    exe,
    exe + ".sig",
    archive,
    archive + ".sig",
    dmg,
    appImage,
    arch,
    "latest.json",
  ])
    expect(version).toContain(join(directory, name));
  expect(feed.slice(0, 3)).toEqual(["release", "create", "updates"]);
  const manifest = read(feed[3]);
  expect(manifest.notes).toBe("Release notes");
  for (const [key, file] of [
    ["windows-x86_64", exe],
    ["darwin-aarch64", archive],
  ]) {
    expect(manifest.platforms[key]).toEqual({
      signature: file + "-signature",
      url: `https://github.com/owner/repo/releases/download/${tag}/${file}`,
    });
  }
});

it.each([arch, appImage])("blocks a release missing %s", (name) => {
  rmSync(join(directory, name));
  const run = vi.fn().mockReturnValue("");
  expect(() => publish(directory, tag, notes, env, run)).toThrow(
    "Expected one",
  );
  expect(run).toHaveBeenCalledTimes(1);
});

it("does not publish if either platform is incomplete", () => {
  const run = vi.fn().mockReturnValue("");
  writeFileSync(join(directory, exe + ".sig"), " ");
  expect(() => publish(directory, tag, notes, env, run)).toThrow("Empty file");
  rmSync(join(directory, dmg));
  expect(() => publish(directory, tag, notes, env, run)).toThrow(
    "Expected one",
  );
  expect(run.mock.calls.every(([cmd]) => cmd === "api")).toBe(true);
});

it("leaves the feed untouched when release creation fails", () => {
  const run = vi
    .fn()
    .mockReturnValueOnce("updates")
    .mockImplementation(() => {
      throw new Error("upload failed");
    });
  expect(() => publish(directory, tag, notes, env, run)).toThrow(
    "upload failed",
  );
  expect(run).toHaveBeenCalledTimes(2);
});

it("retries with published signatures and never rolls the feed back", () => {
  const { manifest } = prepareRelease(
    directory,
    tag,
    "original",
    "https://github.com/owner/repo",
  );
  writeFileSync(join(directory, archive + ".sig"), "rebuilt");
  for (const current of ["0.2.0-rc.1", "0.2.0-rc.2", "0.2.0"]) {
    const run = vi
      .fn()
      .mockReturnValueOnce(tag + "\nupdates")
      .mockReturnValueOnce(JSON.stringify(manifest))
      .mockReturnValueOnce("latest.json")
      .mockReturnValueOnce(JSON.stringify({ version: current }));
    publish(directory, tag, notes, env, run);
    expect(read(join(directory, "latest.json"))).toEqual(manifest);
    expect(run.mock.calls.some(([, cmd]) => cmd === "upload")).toBe(
      current === "0.2.0-rc.1",
    );
  }
});

it("blocks feed updates when a previous release lacks a platform", () => {
  const run = vi
    .fn()
    .mockReturnValueOnce(tag + "\nupdates")
    .mockReturnValueOnce(
      JSON.stringify({
        version: versionFor(tag),
        platforms: { "windows-x86_64": { signature: "old" } },
      }),
    );
  expect(() => publish(directory, tag, notes, env, run)).toThrow(
    "Incomplete published manifest",
  );
  expect(run).toHaveBeenCalledTimes(2);
});

it("publishes stable tags without a prerelease marker", () => {
  const run = vi
    .fn()
    .mockReturnValueOnce("updates")
    .mockReturnValueOnce("")
    .mockReturnValueOnce("latest.json")
    .mockReturnValueOnce(JSON.stringify({ version: "0.2.0-rc.2" }));
  publish(directory, "v0.2.0", notes, env, run);
  expect(run.mock.calls[1]).not.toContain("--prerelease");
  expect(run.mock.calls.at(-1).slice(0, 3)).toEqual([
    "release",
    "upload",
    "updates",
  ]);
});
