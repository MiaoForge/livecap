# Getting started

Build and launch Livecap using the [quick start](../README.md#quick-start).
Complete onboarding or configure a provider later under **Settings →
Connection**. Livecap stores provider API keys in Windows Credential Manager,
macOS Keychain, or a Secret Service keyring on Linux.

## Choose text models

Open **Settings → AI Models** to select GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol,
or GPT-6.3 Astra independently for OpenAI live translation, meeting notes and
questions, and knowledge preparation. Existing installations default to Luna.
These choices leave transcription and Soniox translation unchanged. Model
access, latency, and pricing can vary. Select models before starting a session.

Live translation keeps recent speech and the last confirmed translation in
memory. When a glossary or learned term recurs, Livecap can send up to two
relevant translation examples from the same session. This adds no separate model
calls. Longer prompts can increase token costs.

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
   hides it. Closing the main window stops recording, saves the meeting, and
   waits for automatic follow-up tasks. Once local saving finishes, close again
   to exit early. Requests already sent may still incur charges. If final
   analysis fails, open the record to retry with OpenAI.

When microphone capture is enabled, your voice and system playback are mixed
into one mono stream. Headphones help avoid speaker echo. Livecap checks default
playback and microphone changes on Linux and Windows, and default microphone
changes on macOS. Switching can briefly interrupt capture. If the new device is
unavailable and capture stops, select a working device and start another
session.

Use **Ctrl+Alt+C** to copy the displayed caption pair in reading order. In
Subtitle mode, **Ctrl+Alt+F** freezes or resumes the caption display. Audio
capture, network transmission and billing continue while frozen. Shortcuts are
registered during sessions on supported desktops. Use the caption window buttons
on Wayland or when another app owns the shortcut.

If an established transcription connection drops, Livecap makes up to three
reconnection attempts per session. Capture continues into a bounded queue unless
paused. Stopping cancels retries. Previously sent audio is never replayed, so a
meeting with a network interruption is marked partial even when the connection
recovers. Check the recording for missing words.

**Settings → Knowledge & Storage** estimates available recording minutes using
free disk space and the selected audio rate. During recording, Livecap checks
both free space and the WAV size limit about every 15 seconds of active capture.
Warnings begin at 30 minutes remaining. Other apps can consume disk space faster
than this estimate.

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

With an OpenAI key configured, even Soniox meetings can send transcript excerpts
to OpenAI for live summaries and post-meeting analysis. These requests may incur
additional charges. Under **Settings → Knowledge and Storage**, disable both
**Live summaries** and **Automatic post-meeting analysis** to prevent these
automatic requests. The latter also disables automatic notes and term research.
Turning off notes alone still allows automatic titles and timelines. Manual
requests remain available.

Live summaries use your configured OpenAI key and are enabled by default for
meetings (toggle under **Settings → Knowledge and Storage**). They update
periodically as confirmed speech accumulates, and are finalized into archived
notes when the meeting ends.

## Finding and exporting records

Search the archive by title, original speech, translation or saved notes. The
desktop app searches locally after a short typing pause. Search ignores case and
treats punctuation literally. Unsaved drafts are excluded.

Open a record and choose **导出** for TXT or Markdown with saved notes and
transcript. Choose original or translated SRT or WebVTT for timed captions. Only
segments with valid start and end times are included. Sentence times within a
segment are estimated from text length. Text-only records and free-form rewrites
without a matching timeline support TXT and Markdown.

## Editing and analyzing records

Notes and full-transcript corrections are saved to a local draft after a brief
pause in typing. Wait for **草稿已保存** before quitting. Leaving the record
lets you keep a draft, save the changes, or continue editing. Use **Ctrl+S** or
**Cmd+S** to commit pending edits. AI analysis uses only saved text. For
time-linked citations, correct individual paragraphs. A free-form rewrite
removes the link between the corrected text and audio positions.

The records list distinguishes provisional live summaries, completed notes,
timeline-only results, and interrupted or failed analysis. After a transcript
correction, previous results may be out of date. Open the record to regenerate
notes and the timeline. Restarting Livecap does not automatically resubmit an
interrupted analysis. Manual retries start over and may incur new charges.

Long meetings require multiple OpenAI requests. Livecap processes sections in
order, then combines their time-linked points. Progress appears in the record.
Section summaries can omit details, so check the original audio. If a section
fails, earlier requests can still incur charges. Automatic term research samples
across long transcripts, including the closing remarks.

## Follow-up questions

Ask a question in a saved record and continue in the same panel. Each request
sends the available source excerpts and conversation context to OpenAI. For long
meetings, Livecap selects keyword matches, nearby speech and samples from the
entire meeting. The answer indicates when only excerpts were used. Long
conversations and web research use automatic context compaction. A compressed
conversation can lose details, so check important claims against the cited
original speech.

Closing the panel keeps the conversation in memory. **New conversation**, saving
a transcript correction, or leaving the record clears it. Questions and answers
are not saved in the local archive.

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

Select multiple topics within one domain to build a single library. Add your own
topics on separate lines or separate them with semicolons. In Research, you can
choose a different conference for each selected field. Selecting LLVM / Clang
alone uses the official documentation preset. Combining it with other topics
uses web research.

During preparation, the view follows the current research topic. Select a
different topic to inspect its latest search query, source sites, and sample
translations when available. Select **跟随当前主题** to resume following the
active topic. Expand the activity log to inspect the latest 80 updates.

Term counts are provisional until validation and deduplication finish. You can
cancel preparation and inspect the latest activity without losing the draft.
Requests already sent may still incur charges.

After saving, the overview shows the final term counts by topic, source count,
and estimated cost. Open a topic to browse its terms or search by alias,
translation, topic, or example sentence. The latest run's activity remains in
memory until another run starts or the knowledge view closes.

For older libraries, Livecap removes redundant aliases on load and uses English
examples to resolve clear cases of reversed fields. If a headword still contains
Chinese characters, select **核对含中文的主词** on the overview to compare its
aliases, example, and sources. This filter identifies entries for review without
assigning a translation accuracy score.

Under **学习积累**, import a UTF-8 TXT file with one term per line or a JSON
array of strings. Preview the additions before merging. Imports skip duplicate
spellings regardless of case. The personal list holds up to 100 terms and can be
exported as JSON. Hit counts show how many retained original segments contain
each term. They cover the current caption history only. Review meeting
candidates before starting another session or closing the app. Keep a candidate
for future sessions or dismiss it from the current list.

Enabled libraries flag conflicting translations for shared names and aliases.
Open a term to edit its translation and up to eight aliases. Changes apply to
future sessions. Regenerating a library can replace manual corrections. A 90-day
reminder uses the library update date, which manual edits leave intact.

Automatic speech recognition favors terms related to the meeting topic. For
equally relevant entries, it alternates between subtopics. Manually selected
terms retain priority.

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

## Interrupted meetings

During a meeting, Livecap writes confirmed transcript events to a temporary
local journal alongside the WAV recording. After an unexpected exit, reopen
Livecap to recover available audio and confirmed text as a partial record.
Recovery runs locally and skips meetings still open in another instance. Draft
text, the latest incomplete writes, usage estimates, and AI notes may be
missing. Subtitle sessions do not create recovery files.

Startup reports recovered meetings and outstanding file errors. Under **Settings
→ Knowledge and Storage**, choose **重新检查** to retry recovery and pending
audio deletions. Deleting a record removes its database entry before clearing
the audio file. If the file is busy, close the player and retry cleanup. The
recording can remain on disk until cleanup succeeds.
