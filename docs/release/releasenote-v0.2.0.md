# Livecap v0.2.0

Livecap 0.2.0 adds recovery for interrupted meetings, full-text archive search,
timed subtitle exports, and Linux x86_64 packages.

## Live captions and recording

- Copy the displayed captions with **Ctrl+Alt+C**. In Subtitle mode, use
  **Ctrl+Alt+F** to freeze or resume the display. Capture and billing continue
  while frozen. Use the caption window buttons on Wayland or when a shortcut is
  unavailable.
- Follow default audio device changes on Windows and Linux and default
  microphone changes on macOS. Check estimated recording time in Settings and
  receive a warning when capacity falls to 30 minutes.
- Retry interrupted transcription connections up to three times per session.
  Unconfirmed speech may be missing after a disconnect. Affected meetings are
  marked partial so you can check the recording.
- Review automatic processing before starting a meeting. On restart, Livecap
  attempts to recover audio and confirmed text from interrupted meetings.

## Finding and reviewing meetings

- Search titles, original speech, translations, and saved notes across the
  archive. Filter by recording availability or partial status and sort by date
  or duration.
- Start playback before a long recording finishes loading. Change speed while
  preserving speech pitch and follow corrected paragraphs by timestamp.
- Recover local editing drafts and review unsaved changes before leaving. Export
  saved text as TXT or Markdown and timed original or translated captions as SRT
  or WebVTT.
- Follow analysis progress across long meetings, retry interrupted work, and
  explore diagrams alongside the relevant topics in the notes.

## Models and terminology

- Select models by task and track estimated costs. Follow research progress
  across multiple topics and inspect sources and example translations.
- Import personal terms from TXT or JSON, export a JSON list, and review meeting
  candidates. Edit translations and aliases, compare conflicting translations,
  and identify libraries due for review.

## Installation and compatibility

Download the Windows x64 installer, Apple Silicon disk image, or Linux x86_64
AppImage or Arch package below. The ad-hoc signed macOS build may require
approval in Privacy & Security. Arch Linux and CachyOS users can also
[enable the signed repository](https://github.com/MiaoForge/arch-repo#installation).

Update the desktop client and native host together. Custom clients using
`read_record_audio` now receive raw WAV bytes and should read the total size
from the RIFF header in the first chunk.
