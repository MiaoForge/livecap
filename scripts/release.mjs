import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function versionFor(tag) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-rc[1-9]\d*)?$/.test(tag))
    throw new Error(`Unsupported release tag: ${tag}`);
  return tag.slice(1).replace(/-rc(\d+)$/, "-rc.$1");
}

function parts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(version);
  if (!match) throw new Error(`Invalid update version: ${version}`);
  return match.slice(1).map((part) => (part ? Number(part) : Infinity));
}

export function isNewer(candidate, current) {
  const next = parts(candidate);
  const previous = parts(current);
  const index = next.findIndex((part, i) => part !== previous[i]);
  return index >= 0 && next[index] > previous[index];
}

function read(path) {
  const text = readFileSync(path, "utf8");
  if (!text.trim()) throw new Error(`Empty file: ${path}`);
  return text;
}

function single(directory, suffix) {
  const files = readdirSync(directory).filter((name) => name.endsWith(suffix));
  if (files.length !== 1)
    throw new Error(`Expected one *${suffix} in ${directory}`);
  const file = join(directory, files[0]);
  const stat = statSync(file);
  if (!stat.isFile() || !stat.size) throw new Error(`Invalid asset: ${file}`);
  return files[0];
}

export function stage(bundle, output, mac) {
  mkdirSync(output, { recursive: true });
  const copy = (dir, suffix) => {
    const folder = join(bundle, dir);
    const name = single(folder, suffix);
    copyFileSync(join(folder, name), join(output, name));
    if (suffix !== ".dmg") {
      const sig = name + ".sig";
      read(join(folder, sig));
      copyFileSync(join(folder, sig), join(output, sig));
    }
  };
  if (mac) {
    copy("macos", ".app.tar.gz");
    copy("dmg", ".dmg");
  } else copy("nsis", "-setup.exe");
}

export function prepareRelease(directory, tag, notes, baseUrl) {
  const windows = single(directory, "-setup.exe");
  const mac = single(directory, ".app.tar.gz");
  const dmg = single(directory, ".dmg");
  function platform(name) {
    return {
      signature: read(join(directory, name + ".sig")).trim(),
      url: `${baseUrl}/releases/download/${tag}/${encodeURIComponent(name)}`,
    };
  }
  const manifest = {
    version: versionFor(tag),
    notes,
    platforms: {
      "windows-x86_64": platform(windows),
      "darwin-aarch64": platform(mac),
    },
  };
  const assets = [windows, windows + ".sig", dmg, mac, mac + ".sig"];
  assets.push(
    single(directory, ".AppImage"),
    single(directory, ".pkg.tar.zst"),
  );
  return { manifest, assets };
}

function gh(...args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

export function publish(directory, tag, notesPath, env, run = gh) {
  const repo = env.GITHUB_REPOSITORY;
  const releases = run(
    "api",
    "--paginate",
    `repos/${repo}/releases`,
    "--jq",
    ".[] | select(.draft == false) | .tag_name",
  )
    .trim()
    .split(/\s+/);
  const file = join(directory, "latest.json");
  const version = versionFor(tag);
  const download = (name) =>
    JSON.parse(
      run(
        "release",
        "download",
        name,
        "--pattern",
        "latest.json",
        "--output",
        "-",
      ),
    );
  if (releases.includes(tag)) {
    // Never pair rebuilt files with signatures from an earlier attempt.
    const existing = download(tag);
    if (
      existing.version !== version ||
      !existing.platforms?.["windows-x86_64"]?.signature ||
      !existing.platforms?.["darwin-aarch64"]?.signature
    )
      throw new Error("Incomplete published manifest");
    writeFileSync(file, JSON.stringify(existing, null, 2));
  } else {
    const { manifest, assets } = prepareRelease(
      directory,
      tag,
      read(notesPath),
      `${env.GITHUB_SERVER_URL}/${repo}`,
    );
    writeFileSync(file, JSON.stringify(manifest, null, 2));
    run(
      "release",
      "create",
      tag,
      ...assets.map((name) => join(directory, name)),
      file,
      "--verify-tag",
      "--latest=false",
      "--title",
      `Livecap ${tag}`,
      "--notes-file",
      notesPath,
      ...(version.includes("-rc.") ? ["--prerelease"] : []),
    );
  }

  if (!releases.includes("updates")) {
    run(
      "release",
      "create",
      "updates",
      file,
      "--target",
      env.GITHUB_SHA,
      "--title",
      "Livecap update feed",
      "--prerelease",
      "--latest=false",
    );
    return;
  }
  const names = run(
    "release",
    "view",
    "updates",
    "--json",
    "assets",
    "--jq",
    ".assets[].name",
  )
    .trim()
    .split(/\s+/);
  if (
    names.includes("latest.json") &&
    !isNewer(version, download("updates").version)
  )
    return;
  run("release", "upload", "updates", file, "--clobber");
}

function main(command, env) {
  const tag = env.GITHUB_REF_NAME;
  const version = versionFor(tag);
  const notes = `docs/release/releasenote-${tag}.md`;
  read(notes);
  const directory = "release-assets";
  switch (command) {
    case "validate":
      return;
    case "configure": {
      const pubkey = env.UPDATER_PUBLIC_KEY?.trim();
      if (!pubkey) throw new Error("Missing TAURI_UPDATER_PUBLIC_KEY");
      const base = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`;
      const config = {
        version,
        // Standalone checks already ran the frontend build.
        ...(!env.MAIN_CI && { build: { beforeBuildCommand: null } }),
        bundle: { createUpdaterArtifacts: true },
        plugins: {
          updater: {
            pubkey,
            endpoints: [`${base}/releases/download/updates/latest.json`],
          },
        },
      };
      writeFileSync(
        join(env.RUNNER_TEMP, "livecap-release.json"),
        JSON.stringify(config),
      );
      return;
    }
    case "stage": {
      const mac = process.platform === "darwin";
      const target = mac ? "aarch64-apple-darwin" : "";
      stage(join("src-tauri/target", target, "release/bundle"), directory, mac);
      return;
    }
    case "publish":
      return publish(directory, tag, notes, env);
    default:
      throw new Error("Unknown release command");
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv[2], process.env);
