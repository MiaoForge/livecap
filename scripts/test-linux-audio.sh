#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} != --isolated ]]; then
  exec dbus-run-session -- bash "$0" --isolated
fi
fixture=$(mktemp -d /tmp/livecap-pulse.XXXXXX)
pids=()
cleanup() {
  if (("${#pids[@]}")); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
  rm -rf -- "$fixture"
}
trap cleanup EXIT
# Give the daemons their own sockets and enable only WirePlumber's routing policy.
export XDG_RUNTIME_DIR="$fixture/run" PIPEWIRE_RUNTIME_DIR="$fixture/run"
export XDG_CONFIG_HOME="$fixture/config" XDG_STATE_HOME="$fixture/state" XDG_CACHE_HOME="$fixture/cache"
export PULSE_SERVER="unix:$fixture/run/pulse/native"
mkdir -p -m 700 "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
pipewire > "$fixture/pipewire.log" 2>&1 &
pids+=("$!")
for _ in {1..60}; do
  [[ -S "$XDG_RUNTIME_DIR/pipewire-0" ]] && break
  sleep .05
done
test -S "$XDG_RUNTIME_DIR/pipewire-0"
wireplumber --profile policy > "$fixture/wireplumber.log" 2>&1 &
pids+=("$!")
pipewire-pulse > "$fixture/pulse.log" 2>&1 &
pids+=("$!")
for _ in {1..80}; do
  pactl info >/dev/null 2>&1 && break
  sleep .05
done
pactl info | sed -n '/Server Name:/p'
pactl load-module module-null-sink sink_name=livecap_test_output >/dev/null
pactl load-module module-null-sink sink_name=livecap_test_input_feed >/dev/null
pactl load-module module-remap-source master=livecap_test_input_feed.monitor source_name=livecap_test_microphone channels=1 channel_map=mono >/dev/null
for _ in {1..80}; do
  pactl list short sources | grep -q 'livecap_test_microphone' && break
  sleep .05
done
pactl set-default-sink livecap_test_output
pactl set-default-source livecap_test_microphone
cargo test --locked --manifest-path src-tauri/Cargo.toml \
  audio::linux::tests::captures_default_playback_and_optional_mic_and_discards_audio_during_pause \
  -- --exact --ignored
cargo test --locked --manifest-path src-tauri/Cargo.toml \
  linux_playback::tests::plays_and_discards_queued_samples \
  -- --exact --ignored
