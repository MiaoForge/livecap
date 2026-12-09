# macOS

Livecap supports macOS 13 or later on Apple Silicon. Windows continues to use
WASAPI; macOS uses Apple's
[ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration)
to capture system audio without a virtual audio driver. Audio is converted
locally to the provider's mono PCM16 format. No screen images are recorded or
transmitted.

## Build and run

Install Node.js 24, stable Rust, and Xcode Command Line Tools:

```sh
xcode-select --install
npm ci
npm run tauri dev
```

Build a local application and disk image with:

```sh
npm run tauri -- build --bundles app,dmg -- --locked
```

Find the output under `src-tauri/target/release/bundle/`. The release workflow
builds explicitly with `--target aarch64-apple-darwin`; those packages are under
`src-tauri/target/aarch64-apple-darwin/release/bundle/`.

## Install a release

Download the Apple Silicon `.dmg` from
[GitHub Releases](https://github.com/MiaoForge/livecap/releases), open it, and
drag **Livecap** to **Applications**. Quit any existing instance before
replacing it, then launch Livecap from Applications and eject the disk image.
The `.app.tar.gz` and `.sig` assets are for the updater, not the initial
installation.

Release and local packages use an ad-hoc signature without an Apple Developer ID
certificate. The complete app bundle is sealed for integrity, but the publisher
is not verified and the app is not notarized. If macOS blocks first launch,
confirm you downloaded the official release, try opening the installed app, then
use **System Settings → Privacy & Security → Open Anyway** if available. Follow
[Apple's instructions](https://support.apple.com/en-us/102445); do not disable
Gatekeeper globally. A signature verification failure requires a rebuilt
package, rather than bypassing verification.

## Permissions and credentials

Starting a session checks and requests system audio capture permission before
connecting to a provider. Grant access under **System Settings → Privacy &
Security → Screen & System Audio Recording** (called **Screen Recording** on
older macOS versions) and relaunch Livecap if prompted. Meetings with **Meeting
microphone** enabled also request **Privacy & Security → Microphone** access.

If Livecap remains blocked after an update even with the permission switch
enabled, macOS may still be matching an older ad-hoc signature. Remove Livecap
from **Screen & System Audio Recording** and re-add `/Applications/Livecap.app`,
or reset it with `tccutil reset ScreenCapture com.chenmiaoi.livecap` and grant
access again.

API keys are stored in macOS Keychain. Settings and meeting data live in
`~/Library/Application Support/com.chenmiaoi.livecap/`. Restart the session
after changing output devices or displays. ScreenCaptureKit requires an active
display and interactive desktop session.

## Verification

Run `npm run check`, `sh scripts/test-macos-audio.sh`, and a packaged build. The
Swift checks exercise PCM resampling at both provider rates, mono/stereo input,
and consumer failure. CI checks Apple Silicon macOS; these checks do not
exercise privacy prompts or live capture. Before distributing a macOS build,
verify on a real desktop:

1. Deny capture permission and confirm the session reports a helpful error;
   allow permission, relaunch, and retry.
2. Play system audio and test both OpenAI (24 kHz) and Soniox (16 kHz),
   including the level meter and translated captions.
3. Speak into the default microphone with no system playback, then test both
   sources together. Confirm your voice appears in captions and replay. Deny
   microphone access and verify the error and the system-only option. Pause,
   speak, continue, and verify the paused speech is absent from the recording.
   Leave a silent gap in a meeting, stop, and confirm replay duration and
   transcript alignment. Repeat start/stop and cancel during startup.
4. Save a provider key, relaunch, and confirm retrieval from Keychain. Delete it
   and verify it is no longer configured.
5. Move and resize the transparent caption window; open a knowledge source and
   the local recordings folder.

To verify a packaged build locally:

```sh
node scripts/verify-macos-bundles.mjs src-tauri/target/release/bundle
```

For a build with `--target aarch64-apple-darwin`, use
`src-tauri/target/aarch64-apple-darwin/release/bundle`. Add `--updater` when the
build includes an updater archive. The verifier checks the standalone app, the
copy inside the DMG, and (when requested) the extracted updater app. CI
exercises this check and a regression test that rejects an incomplete signature
and a tampered updater resource.

Updater signatures authenticate update archives separately from ad-hoc
application signing. No Apple certificate or notarization secrets are needed for
the current release process.

## Diagnose missing audio

Run this from the same terminal used for development:

```sh
sh scripts/diagnose-macos-audio.sh --tone
```

The probe uses the same native capture bridge, requests permission, plays a
quiet built-in test sound, and reports packet counts and peak PCM amplitude for
eight seconds. It does not connect to a provider or save captured audio. A
nonzero peak verifies audible capture; no nonzero samples or a capture error
produces a nonzero exit status. Without `--tone`, play audio yourself during the
test. The terminal's permission identity can differ from the installed
application's identity.

Add `--microphone` to request microphone access and inspect that source too:

```sh
sh scripts/diagnose-macos-audio.sh --microphone --tone
```

Speak into the default microphone during the eight-second probe. It reports
microphone packet count and peak separately and fails if no nonzero microphone
samples arrive. The Swift probe examines the two raw sources; Rust mixer tests
verify the combined 20 ms output clock and pause boundaries.

If capture works in the probe but the app stays at “waiting for speech”, inspect
the development terminal for errors.

## Keychain authorization

macOS may prompt when Livecap first reads a saved provider key. Choose **Always
Allow** for a trusted installed copy to remember access (see
[Apple's Keychain access guidance](https://support.apple.com/en-gb/guide/mac-help/kychn002/26/mac/26)).

Livecap caches each provider key in native memory for the lifetime of the
process (zeroed on drop) so macOS only prompts once per launch. Updating or
rebuilding an ad-hoc-signed app can require re-authorization; editing a key
directly in Keychain Access requires restarting Livecap.
