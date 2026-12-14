#!/usr/bin/env bash
set -euo pipefail

tag=${1:?Expected a release tag}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc[1-9][0-9]*)?$ ]] || exit 1
version=${tag#v}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
output=$PWD/release-assets
mkdir -p "$output"
sed "s/@VERSION@/${version/-rc/rc}/" packaging/arch/PKGBUILD.in > "$work/PKGBUILD"
cp src-tauri/target/release/livecap packaging/arch/livecap.desktop \
  src-tauri/icons/{32x32,128x128,128x128@2x,icon}.png \
  LICENSE scripts/hyprland/livecap.lua "$work/"
cd "$work"
desktop-file-validate livecap.desktop
makepkg -g > checksums
cat checksums >> PKGBUILD
makepkg --noconfirm
cp livecap-*.pkg.tar.zst "$output/"
