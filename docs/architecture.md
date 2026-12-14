# Architecture

Livecap is a desktop application built with React + TypeScript in the WebView
and Rust (Tauri v2) in the native backend. The frontend communicates with Rust
through typed commands in [src/api/client.ts](../src/api/client.ts) and receives
real-time updates through Tauri events.

```mermaid
flowchart LR
  subgraph UI["Frontend (React + TypeScript)"]
    W["Workspace (Main Window)"]
    CW["CaptionWindow (Overlay)"]
    DOM["Domain Logic (captions, presentation, scroll)"]
    API["IPC Client (api/client.ts)"]
  end

  subgraph Native["Native Backend (Rust / Tauri)"]
    CMD["IPC Commands (commands/*)"]
    SES["Session Orchestrator (session.rs)"]
    AUD["Audio Capture + Mixer (audio/*, audio_mixer.rs, audio_feed.rs)"]
    PRV["Providers (openai.rs, soniox.rs, luna.rs, openai_responses.rs)"]
    AI["Meeting AI & Knowledge (live_summary.rs, record_ai.rs, knowledge_generate/*)"]
    STG["SQLite Storage (storage/*)"]
    CRD["OS Credentials (credentials.rs)"]
  end

  W --> DOM
  W --> API
  W -- "livecap-caption-state" --> CW
  API --> CMD
  CMD --> SES
  CMD --> STG
  CMD --> CRD
  CMD --> AI
  SES --> AUD
  SES --> PRV
  SES --> AI
  SES --> STG
  PRV -- "transcript / usage events" --> W
```

## Frontend layers (`src/`)

| Layer                                                    | Responsibility                                                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [src/api/client.ts](../src/api/client.ts)                | Tauri `invoke` wrapper and shared IPC data types                                                                      |
| [src/lib/format.ts](../src/lib/format.ts)                | Currency, duration, date, error, download, session-status, and caption-surface helpers                                |
| [src/domain/](../src/domain/captions.ts)                 | Pure state & presentation logic (`captions`, `captionPresentation`, `sessionPresentation`, `scrollFollowing`, `hash`) |
| [src/hooks/](../src/hooks/useTranscriptFollow.ts)        | Reusable React hooks for hash navigation and transcript auto-scrolling                                                |
| [src/components/](../src/components/Dialog.tsx)          | Shared UI primitives (`Dialog`, `Switch`, `Notifications`, `NotesDocument`, `MeetingDiagram`, `UsageChart`)           |
| [src/features/](../src/features/workspace/Workspace.tsx) | Feature views (`workspace`, `captions`, `records`, `usage`, `knowledge`, `settings`)                                  |

The main window (`Workspace`) owns the session lifecycle and broadcasts caption
snapshots to the independent overlay window (`CaptionWindow`, loaded via
`?window=captions`).

## Native backend modules (`src-tauri/src/`)

| Module                                                                                                                                                                              | Responsibility                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [lib.rs](../src-tauri/src/lib.rs)                                                                                                                                                   | Tauri builder, managed state setup, window lifecycle hooks, and command registration                                              |
| [commands/](../src-tauri/src/commands/mod.rs)                                                                                                                                       | Tauri IPC commands split by domain (`settings`, `session`, `knowledge`, `records`, `shell`)                                       |
| [session.rs](../src-tauri/src/session.rs)                                                                                                                                           | Coordinates audio capture, provider WebSocket streams, live translation, live summaries, and post-session archiving               |
| [audio.rs](../src-tauri/src/audio.rs) & [audio/](../src-tauri/src/audio/linux.rs)                                                                                                   | Platform audio capture: Windows WASAPI (`windows.rs`), macOS ScreenCaptureKit + Swift (`macos.rs`), Linux PulseAudio (`linux.rs`) |
| [audio_mixer.rs](../src-tauri/src/audio_mixer.rs) & [audio_feed.rs](../src-tauri/src/audio_feed.rs)                                                                                 | 20 ms clock PCM16 mixer (system + microphone) and pause-generation-gated audio forwarding                                         |
| [openai.rs](../src-tauri/src/openai.rs) & [soniox.rs](../src-tauri/src/soniox.rs)                                                                                                   | Realtime speech-to-text WebSocket adapters converting provider frames into shared `StreamEvent`s                                  |
| [openai_responses.rs](../src-tauri/src/openai_responses.rs)                                                                                                                         | Shared HTTP client pool, Responses API transport, status mapping, and `output_text` extraction                                    |
| [luna.rs](../src-tauri/src/luna.rs)                                                                                                                                                 | Live translation worker (selected OpenAI model) with glossary, knowledge hints, and rolling context                               |
| [transcript.rs](../src-tauri/src/transcript.rs) & [transcript_segments.rs](../src-tauri/src/transcript_segments.rs)                                                                 | Shared transcript event model and cross-batch sentence boundary assembly                                                          |
| [live_summary.rs](../src-tauri/src/live_summary.rs)                                                                                                                                 | Coalesces confirmed original speech and generates periodic provisional meeting summaries                                          |
| [record_ai.rs](../src-tauri/src/record_ai.rs)                                                                                                                                       | Generates post-meeting source-linked notes, timelines, relationship diagrams, and Q&A answers                                     |
| [knowledge.rs](../src-tauri/src/knowledge.rs), [knowledge_generate/](../src-tauri/src/knowledge_generate/mod.rs), [knowledge_documents.rs](../src-tauri/src/knowledge_documents.rs) | Domain terminology model, web/document research pipelines, and bounded ASR keyword selection                                      |
| [storage/](../src-tauri/src/storage/mod.rs)                                                                                                                                         | SQLite persistence split into `settings`, `records`, `knowledge`, and `usage` with WAL mode and versioned migrations              |
| [records.rs](../src-tauri/src/records.rs), [usage.rs](../src-tauri/src/usage.rs), [terms.rs](../src-tauri/src/terms.rs)                                                             | WAV recording/chunked playback, cost metering, and in-session learned term tracking                                               |
| [credentials.rs](../src-tauri/src/credentials.rs) & [tls.rs](../src-tauri/src/tls.rs)                                                                                               | OS keychain/vault credential cache (zeroized on drop) and explicit `aws-lc-rs` rustls initialization                              |

## IPC & Event Contract

- **Commands** (invoked via `api(command, args)`):
  - **Settings & credentials**: `load_settings`, `save_settings`, `has_api_key`,
    `save_api_key`, `delete_api_key`, `app_update_info`,
    `caption_window_uses_compositor`
  - **Live sessions**: `start_session`, `stop_session`, `set_meeting_paused`,
    `dismiss_learned_term`
  - **Knowledge libraries**: `load_knowledge`, `list_knowledge_libraries`,
    `generate_knowledge`, `cancel_knowledge`, `set_knowledge_enabled`,
    `remove_knowledge_entry`, `clear_knowledge`, `open_knowledge_source`
  - **Records & usage**: `list_records`, `get_record`, `update_record`,
    `save_record_draft`, `recover_meetings`, `delete_record`,
    `read_record_audio`, `generate_record_notes`, `ask_record`, `list_usage`,
    `list_knowledge_usage`, `storage_info`, `open_storage_folder`
- **Backend → Frontend events**: `session-status`, `transcript`, `audio-level`,
  `translation-warning`, `session-usage`, `session-terms`, `session-summary`,
  `records-updated`, `record-summary-status`, `meeting-close-pending`,
  `usage-updated`, `knowledge-progress`, `knowledge-updated`,
  `knowledge-learning`
- **Window-to-window events**: `livecap-caption-state`, `livecap-caption-ready`,
  `livecap-stop-request`

## Audio capture, mixing & pause boundaries

- **Windows** ([audio/windows.rs](../src-tauri/src/audio/windows.rs)): WASAPI
  loopback capture plus an optional WASAPI microphone client.
- **macOS** ([audio/macos.rs](../src-tauri/src/audio/macos.rs) +
  [native/AudioCapture.swift](../src-tauri/native/AudioCapture.swift)):
  ScreenCaptureKit bridge (audio only, no screen frames) plus optional
  `AVCaptureSession` microphone capture. The caption window uses Tauri's
  `macos-private-api` for native transparency.
- **Linux** ([audio/linux.rs](../src-tauri/src/audio/linux.rs)): PulseAudio (or
  PipeWire's PulseAudio service) recording streams on the default playback
  monitor and optional default input. Streams are closed during pause and
  reopened on resume to discard native buffering.

When microphone capture is enabled in Meeting mode, system playback and
microphone audio enter a shared Rust PCM16 mixer
([audio_mixer.rs](../src-tauri/src/audio_mixer.rs)) running on a 20 ms clock.
Source queues are bounded to 250 ms to prevent clock drift, and summation clamps
PCM16 peaks.

Pause/resume increments the `AudioFeed` generation counter
([audio_feed.rs](../src-tauri/src/audio_feed.rs)). Both the recorder and
provider share the same ordered packet feed so pause duration is excluded from
both WAV recordings and transcript timestamps. Disk writes happen outside the
feed mutex. OpenAI commits the active turn and clears pre-roll on pause; Soniox
sends manual finalization and filters its control token. Both keep the
connection alive with periodic keepalive frames while paused.

## Recording playback

The main window requests WAV audio by record ID through the local
[`recording` protocol](../src-tauri/src/recording_stream.rs). The native handler
looks up the recording, then reads at most 256 KiB per response on a blocking
worker. The media element requests metadata first and can seek directly to a
later byte range. No local network listener is required.

When the WebView cannot play the stream, the
[PCM player](../src/features/records/pcmPlayback.ts) reads the 44-byte header
written by Livecap and requests mono PCM16 samples at the selected position. It
reads two seconds of source audio per chunk and schedules at most two buffers on
the Web Audio clock.

The media element enables pitch preservation. If that control is missing or the
stream cannot play, the PCM player uses
[waveform similarity overlap-add](../src/features/records/timeStretch.ts) to
change duration at the original sample rate. It carries overlap between reads
and tracks playback on the original transcript timeline. Only an explicit
[download](../src/features/records/RecordingDownload.tsx) assembles the entire
WAV into a blob.

## Storage, knowledge & credentials

- **SQLite (`livecap.sqlite3`)**: Opened in WAL mode with a 5 s `busy_timeout`,
  `secure_delete = ON`, secondary indexes on timestamp columns, and one-time
  `PRAGMA user_version` migrations. `knowledge_libraries` is the single source
  of truth for domain libraries (existing single-cache `knowledge_cache` rows
  are migrated once at schema v1). Meeting audio WAV files live in the sibling
  `recordings/` directory.
- **Knowledge snapshots**: Sessions capture a combined snapshot of enabled
  libraries at startup so background preparation does not disrupt an active
  session. Entries are interleaved across libraries before bounded ASR keyword
  selection.
- **Credentials**: Managed by [credentials.rs](../src-tauri/src/credentials.rs)
  via Windows Credential Manager, macOS Keychain, or Linux Secret Service. Reads
  are serialized and cached per process in `Zeroizing<String>`; the frontend can
  check presence, save, or delete keys, but never read raw secrets.
- **TLS**: [tls.rs](../src-tauri/src/tls.rs) installs rustls's `aws-lc-rs`
  crypto provider once at startup before any HTTP, WebSocket, or updater client
  is created.

## Meeting recovery and analysis

[Recovery](../src-tauri/src/storage/recovery.rs) reconciles locked meeting
journals with SQLite on workspace startup and manual retry. Archival removes the
pending marker in the same transaction as the record insert. Deletion queues the
audio filename in the transaction that removes the record. Retrying removal of a
missing file is safe.

[Analysis state](../src-tauri/src/storage/analysis.rs) uses per-record file
locks to distinguish active workers in other processes from interrupted work.
Final results and completion state commit together. Drafts remain separate from
saved transcripts. Paragraph corrections carry source times per nonempty line,
which free-form rewrites invalidate.

[Coverage](../src-tauri/src/record_ai/coverage.rs) divides long transcripts into
bounded requests and recursively merges chronological timeline points. Each
intermediate request records its usage before the next request. The final
source-time map belongs to the inputs of the final request. Questions retain
stable source IDs across retrievals and reject citations to sources outside the
selected subset.
