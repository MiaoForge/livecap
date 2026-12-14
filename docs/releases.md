# Desktop releases

Push a tag of the form `vX.Y.Z` or `vX.Y.Z-rcN` to trigger the release workflow.
RC numbering starts at 1. Commit a non-empty English
`docs/release/releasenote-<tag>.md` before tagging. GitHub uses that file as the
release body and marks RCs as prereleases.

## Signing configuration

Set the following in the repository's GitHub Actions settings.

| Name                                 | Type     | Value                                         |
| ------------------------------------ | -------- | --------------------------------------------- |
| `TAURI_UPDATER_PUBLIC_KEY`           | Variable | Contents of the Tauri updater public key file |
| `TAURI_SIGNING_PRIVATE_KEY`          | Secret   | Contents of the matching private key file     |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret   | Signing key password, if set                  |

Generate the key with `npm run tauri -- signer generate`.

## Build and publication

Windows x64, macOS Apple Silicon and Linux x86_64 build in parallel. Each
compiler job restores the main branch's Rust cache, uses Thin LTO for release
compilation, and stages its assets. Debug dependencies in the cache may still
need recompilation for the release profile.

If a push to `main` triggered CI for the exact tagged commit, packaging can
overlap with that run. Publication requires that run to succeed. If it failed or
was canceled, rerun CI for that commit before retrying publication. When no
matching run exists, Windows and macOS run `npm run check` and the macOS job
also runs the PCM conversion test.

A single publisher creates the release with the Windows NSIS installer, macOS
disk image, updater archive, both updater signatures, Linux packages and one
manifest. A failed build blocks all platforms. Rerun failed jobs to retry. If
the release already exists, the publisher reuses its manifest so the signatures
match its assets. Only the publisher has write access to repository contents.

## Update feed

The updater in **Settings → General** reads the
[MiaoForge Livecap update manifest](https://github.com/MiaoForge/livecap/releases/download/updates/latest.json).
Release builds set the manifest URL to the repository running the workflow, so a
fork can publish its own signed updates. The manifest advertises the highest
published version across stable and RC releases. Tags and the app display use
`-rcN`. The installer and update manifest use `-rc.N` so RC numbers sort
numerically.

Clients must be able to download the manifest and installer without
authentication. Local builds without an update source show that status in
Settings. See the
[Tauri updater documentation](https://v2.tauri.app/plugin/updater/) for the
manifest and signature format.

## macOS releases

macOS packages use an **ad-hoc signature**
(`bundle.macOS.signingIdentity: "-"`). No Apple Developer ID certificate or
notarization credentials are required. Tauri seals the complete application
bundle before creating the DMG and updater archive. Before uploading assets, the
workflow verifies the standalone `.app`, the application inside the mounted DMG,
and the extracted updater application with `codesign --verify --deep --strict`.
A broken or incomplete signature fails publication.

Ad-hoc signing checks bundle integrity without verifying the publisher. These
builds are not notarized and can require approval in macOS Privacy & Security on
first launch. See
[installation and security notices](macos.md#install-a-release).

The `TAURI_SIGNING_PRIVATE_KEY`, password, and public key are still required for
updater archives. This is Livecap's own update authentication key, separate from
Apple code signing. See
[Tauri ad-hoc signing](https://v2.tauri.app/distribute/sign/macos/#ad-hoc-signing).

## Linux builds

The reusable Linux workflow builds Livecap on Ubuntu 24.04 and extracts the
AppImage to check its entry point. An Arch container checks the same binary's
dynamic dependencies and runs `makepkg` as an unprivileged user. The Arch
version for `v0.2.0-rc2` is `0.2.0rc2-1`, which sorts before `0.2.0-1`. The
manual Linux workflow builds artifacts for an existing tag without modifying the
release. See [Linux development](development.md#linux) for local prerequisites.

The
[MiaoForge Arch repository](https://github.com/MiaoForge/arch-repo#installation)
checks GitHub Releases hourly. It signs and distributes the initial `v0.2.0-rc2`
package and subsequent stable versions. Verify this fingerprint before trusting
the repository key:

```text
ECE0 1F29 02D4 1DD0 841D  76BC 0516 0BD5 9EA8 2E7D
```

Use pacman for repository updates. Standalone AppImages are updated manually.
The Windows and macOS updater manifest does not advertise Linux builds.
