# Livecap v0.2.0-rc1

This release candidate improves playback of long recordings, makes older
meetings easier to find, and brings diagrams closer to the discussion they
explain.

## Recording playback

- Start listening before the entire recording loads. Seeking requests only the
  audio needed at the new position.
- Keep speech at its original pitch when changing playback speed.
- Reduce repeated work while dragging the playhead and following a transcript.
- Use native playback on Linux to avoid a WebKitGTK audio crash when opening a
  saved recording.

## Records and meeting notes

- Search titles across the entire archive, including meetings beyond the
  previous 200-record limit. Filter by recording availability or partial status,
  sort by date or duration, and load more results in batches of 40.
- Keep filters when returning from a meeting. Highlight transcript matches and
  show how many rows match the search.
- Separate the meeting overview from the full minutes. Display interactive
  diagrams and comparison bars alongside related topics.
- Keep transcript corrections and note drafts consistent while editing.

## Workspace

- Reduce repeated rendering during live transcription and defer loading usage
  history until the usage page opens.
- Keep playback controls, transcript text, and cost details accessible in
  smaller windows. Open language and connection settings directly from home.

## Compatibility

The desktop client and native host must be updated together. The internal
`read_record_audio` command now returns raw WAV bytes. Custom clients should
read the total size from the RIFF header in the first chunk.

Windows x64 and Apple Silicon packages are published in sequence. The macOS
build is ad-hoc signed and may require approval in Privacy & Security. Linux
users can build from source.
