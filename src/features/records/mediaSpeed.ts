type RateControl = {
  playbackRate: number;
  preservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
};

// Older WebViews may expose only the prefixed control.
export function setMediaSpeed(player: RateControl, speed: number): boolean {
  const control =
    typeof player.preservesPitch === "boolean"
      ? "preservesPitch"
      : "webkitPreservesPitch";
  if (typeof player[control] === "boolean") player[control] = true;
  if (speed !== 1 && !player[control]) return false;
  player.playbackRate = speed;
  return true;
}
