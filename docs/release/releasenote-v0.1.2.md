# Livecap v0.1.2

Livecap v0.1.2 introduces a redesigned onboarding and workspace interface,
multi-domain Knowledge Space libraries, live meeting summaries, Linux desktop
support, and major responsiveness and reliability improvements.

## Interface and live captions

- Redesign first-launch onboarding into a guided 3-step setup and refine the
  workspace layout, sidebar status, and home launcher.
- Prevent vertical text clipping in the floating caption overlay window.
- Join unfinished sentences cleanly across audio batches before final
  translation.
- Synchronize workspace navigation with URL fragments, refresh, and browser
  history.
- Show errors, warnings, and operation notices in a dismissible bottom-right
  stack without shifting page content.

## Meetings and records

- Display live original speech alongside translation or an automatically updated
  summary with diagrams and timestamp links back to the recording.
- Follow new speech independently in each transcript pane; scrolling up pauses
  auto-scroll and **Back to latest** resumes it.
- Keep microphone recording enabled by default for meetings, with the toggle in
  **Settings**.
- Delete saved meeting records (audio, transcript, translation, and notes) while
  retaining usage accounting.

## Knowledge Space

- Save multiple domain knowledge libraries, enable them together, and share the
  ASR keyword budget across domains. Existing single-library data migrates
  automatically.
- Prepare or refresh a domain during an active meeting without interrupting the
  current session's vocabulary snapshot.
- Retry transient OpenAI errors (`429`, `5xx`, network failures) automatically
  and preserve already-extracted document batches when an individual batch
  fails.
- Offload HTML document parsing and heavy I/O commands off the UI main thread so
  the interface stays responsive during knowledge preparation.

## Platform support and reliability

- **macOS (Apple Silicon, macOS 13+)**: Publish ad-hoc-signed `.app`, `.dmg`,
  and updater archives with explicit audio capture permission verification.
- **Linux**: Add PulseAudio/PipeWire system playback and microphone capture,
  Hyprland floating caption overlay support, and a `0600` local credential file
  fallback when D-Bus Secret Service is unavailable.
- Isolate startup resource loading so a single storage or key error does not
  block unrelated pages.
- Refactor frontend and Rust backend layers with versioned SQLite migrations and
  expanded unit test coverage.

## Installation notes

- **Windows**: x64 NSIS installer and signed updater packages.
- **macOS**: Apple Silicon (macOS 13 or later) ad-hoc-signed `.dmg` and updater
  archives. See the
  [macOS guide](https://github.com/MiaoForge/livecap/blob/v0.1.2/docs/macos.md)
  for first-launch approval and audio permissions.
- **Linux**: Built from source; see the
  [Linux development guide](https://github.com/MiaoForge/livecap/blob/v0.1.2/docs/development.md#linux).
