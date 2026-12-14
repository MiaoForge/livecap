<h1 align="center">Livecap</h1>

<p align="center">
  <a href="https://github.com/MiaoForge/livecap/actions/workflows/ci.yml"><img src="https://github.com/MiaoForge/livecap/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="License: GPL-3.0-only" /></a>
  <a href="docs/development.md"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue" alt="Platform: Windows, macOS, and Linux" /></a>
  <a href="https://github.com/MiaoForge/livecap/releases"><img src="https://img.shields.io/github/v/release/MiaoForge/livecap?label=release" alt="Latest release" /></a>
</p>

<p align="center"><a href="README-zh.md">简体中文</a> · <a href="docs/README.md">Documentation</a></p>

Live bilingual captions and replayable meeting records for Windows, macOS, and
Linux.

Livecap translates the audio you hear on your computer. Keep captions in a
movable overlay while watching a video or joining a call, or save a meeting for
review afterward.

![Livecap home screen showing subtitle and meeting modes](docs/images/workspace.jpg)

_The Livecap workspace in Simplified Chinese._

## From live captions to meeting review

- **Subtitle mode** shows original text and translations in a separate overlay.
  Audio and text are cleared after the session, and usage totals are retained.
- **Meeting mode** saves a recording and transcript. Replay the audio, correct
  text, and jump from notes or timeline entries to the relevant moment.
- **Knowledge Space** prepares terminology from public sources and reuses it in
  later sessions.
- **Usage** shows estimated provider costs for captions, meetings, and knowledge
  preparation.

Livecap uses your OpenAI or Soniox API key and stores it in Windows Credential
Manager, macOS Keychain, or a Secret Service keyring on Linux. The selected
provider receives system playback audio, including sounds from other apps and
notifications. Meetings also capture the default microphone unless you turn off
**Meeting microphone** under **Settings → General** before starting. See
[getting started](docs/getting-started.md) for setup and local data details.

## Get Livecap

[GitHub Releases](https://github.com/MiaoForge/livecap/releases) provides
Windows x64 installers, macOS Apple Silicon disk images, and Linux x86_64
AppImage and Arch packages. Windows and macOS users can check for updates under
**Settings → General**.

On Arch Linux or CachyOS, follow the
[signed repository setup](https://github.com/MiaoForge/arch-repo#installation)
once, then use `sudo pacman -Syu livecap`. For a standalone AppImage, mark the
download executable and launch it. Download new AppImages manually.

### Quick start

On Windows, install Node.js 24, stable Rust with the MSVC toolchain, Visual
Studio C++ Build Tools, and WebView2. From the project directory, run:

```powershell
npm ci
npm run tauri dev
```

On macOS 13 or later (Apple Silicon), install Node.js 24, stable Rust, and Xcode
Command Line Tools (`xcode-select --install`), then run the same npm commands in
Terminal. Allow Livecap under **System Settings → Privacy & Security → Screen &
System Audio Recording** when starting the first session, then relaunch it if
requested. See [macOS setup and verification](docs/macos.md).

Choose OpenAI or Soniox under **Settings → Connection**, save your API key, and
start a subtitle or meeting session.

On Linux, [build from source](docs/development.md#linux) and use PulseAudio or
PipeWire with its PulseAudio service for system and microphone capture.

## Documentation

- [Getting started](docs/getting-started.md) covers provider setup, session
  modes, and data storage.
- [Development](docs/development.md) covers local builds, tests, and CI.
- [Architecture](docs/architecture.md) explains audio capture, translation, and
  persistence.
- [Releases](docs/releases.md) covers signed installers and the update feed.

## Contribute

Read the [repository instructions](AGENTS.md) and run `npm run check` before
committing.

## License

[GNU General Public License v3.0 only](LICENSE) (`GPL-3.0-only`).
