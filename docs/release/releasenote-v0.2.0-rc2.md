# Livecap v0.2.0-rc2

This release candidate adds per-task model selection and makes it easier to
follow knowledge research, check sources, and review the resulting glossary.

## Models and long sessions

- Choose a text model for each supported task in Settings, including GPT-6.3
  Astra. Usage estimates reflect the selected model.
- Remove fixed client-side output caps for text generation. Provider limits
  still apply.
- Retain context during long translations and meeting follow-ups. Reuse research
  checkpoints and recover usable material from truncated replies when possible.

## Knowledge Space

- Combine several focus topics in one library. Choose a conference separately
  for each research field or add custom topics.
- Follow planning, research, extraction, and saving. Inspect search queries,
  source websites, and sample translations as they become available. Switch
  topics without interrupting generation.
- Review saved terms by topic, see which topics have no entries after
  deduplication, and search translations, aliases, and example sentences.
- Keep unrelated topics separate during research and filter citations by topic.
  Remove redundant aliases and flag Chinese headwords for review in older
  libraries.
- Spread speech recognition keywords across equally relevant topics while
  preserving priority for manually selected terms.

## Availability

Download the Windows x64 installer, Apple Silicon disk image, or Linux x86_64
AppImage or Arch package below. The ad-hoc signed macOS build may require
approval in Privacy & Security. Arch Linux and CachyOS users can also
[enable the signed repository](https://github.com/MiaoForge/arch-repo#installation)
for updates.
