# Development

Use the platform prerequisites in the
[project README](../README.md#quick-start). Install the Rust quality tools and
JavaScript dependencies from the repository root.

```powershell
rustup component add rustfmt clippy
npm ci
npm run tauri dev
```

Use `npm run dev` for a browser layout preview. Desktop features such as system
audio capture, system credentials, and the local database require the Tauri app.

| Command                                                  | Purpose                                                   |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `npm run check`                                          | Run the checks used by CI                                 |
| `npm run format`                                         | Format maintained frontend, documentation, and Rust files |
| `npm run format:check`                                   | Verify Prettier and rustfmt formatting                    |
| `npm run lint`                                           | Run ESLint and Clippy                                     |
| `npm test`                                               | Run frontend tests                                        |
| `npm run test:rust`                                      | Run locked Rust tests                                     |
| `npm run tauri -- build --debug --no-bundle -- --locked` | Build the desktop executable                              |

CI checks pull requests and pushes to `main` on Windows, macOS, and Ubuntu 24.04
with npm and Rust caches. Only main CI saves the shared Rust dependency cache.
Debug packaging reuses the frontend output from `npm run check`. The
[release workflow](releases.md) requires checks for the tagged commit before
publication. macOS jobs use `macos-latest` on Apple Silicon.

The test suite covers application behavior with fixtures and local test
services. Live provider quality and native UI behavior need separate
verification.

## Linux

Linux can build the Tauri desktop app and run the same checks as CI. Audio
capture and recording playback use PulseAudio or the PipeWire PulseAudio service
(`pipewire-pulse`). Playback streams PCM through `libpulse-simple`, which ships
with the PulseAudio client libraries on Arch and Ubuntu. Opening a recording
does not require WebKitGTK media plugins.

Install Node.js 24 with npm, stable Rust with Clippy and rustfmt, and the
[Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux). On
CachyOS or Arch Linux, install the system packages with pacman.

```sh
sudo pacman -S --needed base-devel npm webkit2gtk-4.1 dbus libpulse xdotool openssl libayatana-appindicator librsvg xdg-utils
```

On Ubuntu 24.04, install the development headers and libraries with apt.

```sh
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libdbus-1-dev libpulse-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev xdg-utils
```

Run `npm ci` and `npm run check` from the repository root. Use
`npm run tauri dev` in a desktop session or build the executable with the
command above. Saving provider keys requires a running, unlocked Secret Service
keyring. Opening saved sources and the data directory uses `xdg-open`.

Run `bash scripts/test-linux-audio.sh` to test native capture and playback. It
uses PipeWire, WirePlumber with its `policy` profile, and the PulseAudio tools
`pactl` and `pacat` to run an isolated server with virtual devices. The test
generates tones locally and exercises playback capture, optional microphone
mixing, pause, resume, stop, and playback queue flushing.

### Hyprland

Under native Wayland, the compositor controls caption window placement and
stacking. On Hyprland with Lua configuration, copy
[the Livecap window rule](../scripts/hyprland/livecap.lua) to
`~/.config/hypr/livecap.lua`, add `require("livecap")` to `hyprland.lua`, and
run `hyprctl reload`. Open the separate caption window from the preview next to
**Settings → Subtitle Appearance** to apply the rule.

The rule floats the subtitle window near the bottom of its monitor, pins it
across workspaces, and skips initial focus. Livecap's appearance settings still
control the subtitle background opacity. Use Hyprland's window controls to unpin
or reposition the floating window.

## Dependency maintenance

The npm overrides in `package.json` keep Excalidraw 0.18.1 compatible with React
19 through Radix Tabs 1.2.1 and replace vulnerable transitive versions of
nanoid, KaTeX, lodash-es, and minimatch. Keep nanoid 3 for Excalidraw and nanoid
5 for the Mermaid converter; their supported module formats differ. Revisit
these overrides when upgrading the parent packages. Validate changes with a
clean `npm ci`, `npm audit --registry=https://registry.npmjs.org`,
`npm run check`, and a browser check of diagram rendering and export.

`MeetingDiagram` uses Dagre to lay out inline SVG diagrams. It loads Excalidraw
only for editable exports. Because Excalidraw and Mermaid ship a ~1.82 MB
prebundled chunk, `vite.config.ts` sets `chunkSizeWarningLimit: 2000`; revisit
this when upgrading diagram dependencies.

See [repository instructions](../AGENTS.md) for contribution conventions and
[releases](releases.md) for distribution.

See [macOS](macos.md) for native audio permissions, building, and manual
verification.
