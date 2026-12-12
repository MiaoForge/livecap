# Getting started

Build and launch Livecap using the [quick start](../README.md#quick-start).
Complete onboarding or configure a provider later under **Settings →
Connection**. Livecap stores provider API keys in Windows Credential Manager,
macOS Keychain, or a Secret Service keyring on Linux.

## Start a session

1. Choose **Subtitle** for live captions or **Meeting** for a replayable record.
2. Choose **Translate to** under **Settings → Language & Translation**. Input
   speech is detected automatically.
3. Start the session and confirm the audio transmission notice. Livecap captures
   system playback audio; in Meeting mode it also captures the default
   microphone unless **Meeting microphone** (`会议麦克风`) is turned off under
   **Settings → General**. Subtitle mode never opens the microphone.
4. In Meeting mode, use **Pause meeting** / **Continue meeting** in the app or
   caption window to pause and resume within the same record. Pause time is
   excluded from both the audio recording and transcript timestamps. (Note:
   Soniox still bills for connection duration while paused; see its
   [keepalive docs](https://docs.soniox.com/stt/rt/connection-keepalive).)
5. Stop the session from the app or caption window. Closing the caption window
   hides it.

When microphone capture is enabled, your voice and system playback are mixed
into one mono stream (headphones help avoid speaker echo). Restart the session
after changing system audio devices.

On Linux, Livecap captures the monitor of the default playback device (and
optional default microphone) via PulseAudio or PipeWire's PulseAudio service.

Subtitle mode discards audio and text when the session ends while retaining
usage totals. Meeting mode saves audio and transcripts locally for replay,
editing, export, and AI notes/Q&A.

## Live meeting workspace

During a meeting, the right pane displays the original transcript with speaker
labels and timestamps, and the left pane switches between translations and a
live summary with key points and source timestamps. Scrolling up pauses
auto-follow. Click **Back to latest** to resume.

Live summaries use your configured OpenAI key and are enabled by default for
meetings (toggle under **Settings → Knowledge and Storage**). They update
periodically as confirmed speech accumulates, and are finalized into archived
notes when the meeting ends.

## Illustrated notes

Live summaries and archived minutes place process and relationship diagrams
beside related topics when the source material supports them. Select a timed
node to locate the original speech or replay it in an archived recording. You
can enlarge each figure, save an SVG image, or download an editable Excalidraw
file. Comparable values with matching units can also appear as bars inside
tables. Switch to plain text to read the original Markdown.

## Knowledge and usage

Use **Knowledge Space** to build domain terminology libraries from public
documentation and reuse them across sessions. You can maintain multiple domain
libraries and toggle each independently; all enabled libraries apply to the next
session, and preparing a new library can run in the background during an active
meeting.

The **Usage** page displays estimated costs based on recorded audio duration and
provider-reported tokens. Refer to provider invoices for actual billing.

## Local data

Livecap stores settings, terminology libraries, meeting records, and usage in
`livecap.sqlite3`, with meeting WAV recordings in the sibling `recordings/`
folder:

- **Windows**: `%LOCALAPPDATA%\com.chenmiaoi.livecap\`
- **macOS**: `~/Library/Application Support/com.chenmiaoi.livecap/` (see
  [macOS setup](macos.md))
- **Linux**: `$XDG_DATA_HOME/com.chenmiaoi.livecap/` (defaults to
  `~/.local/share/com.chenmiaoi.livecap/`)
