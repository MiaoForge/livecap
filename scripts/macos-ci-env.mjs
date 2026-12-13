import { readFileSync } from "node:fs";

const config = new URL("../src-tauri/tauri.conf.json", import.meta.url);
const { bundle } = JSON.parse(readFileSync(config, "utf8"));
const minimum = bundle.macOS.minimumSystemVersion;
if (typeof minimum !== "string" || !/^\d+\.\d+(?:\.\d+)?$/.test(minimum)) {
  throw new Error("Invalid macOS minimum system version");
}

// Match Tauri's build environment so cc can reuse native dependencies.
console.log(`MACOSX_DEPLOYMENT_TARGET=${minimum}`);
// The test profile inherits dev. Keep debug assertions but omit symbols.
console.log("CARGO_PROFILE_DEV_DEBUG=0");
