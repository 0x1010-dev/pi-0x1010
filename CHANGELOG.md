# Changelog

All notable changes to pi-0x1010. Format: one section per release, newest
first. Release process: [`docs/releasing.md`](./docs/releasing.md).

## v0.8.0 — 2026-12-27

### Added

- **pi-llama-think**: always-thinking template support (e.g. Muse
  Glimmer) — effort discovery prefers `chat_template_caps`, falls back to
  dict-map guard parsing; `off` maps to the weakest accepted effort.
- **qwen4-cjk-guard**: new extension banning CJK-range token ids via
  `logit_bias` injection (pair format) for Qwen4-35B-A3B.
- **pi-notebook**: freeze injected section per session to preserve prompt
  cache; handoff stays cache-neutral.
- CI (GitHub Actions: typecheck, tests, format check), `LICENSE`,
  per-extension READMEs for `pi-llama-think` and `qwen4-cjk-guard`,
  `npm run check` gate.

### Changed

- **pi-llama-think**: client and model mapping extracted to `client.ts` /
  `models.ts` and unit-tested; one failing `/props` degrades only that
  model; `/props` calls capped at 4 in flight.
- **pi-notebook**: all writes are atomic (temp file + rename); ID
  allocation is serialized across processes via an allocation lock;
  unparseable `settings.json` now warns instead of silently using defaults;
  `context_compact` is always registered and gated inside the tool so config
  changes apply without `/reload`.
- **pi-context-bar**: `/cbar [on|off|toggle]`; previous TUI state is cleaned
  up when a non-TUI session starts.
- **psp-tmux**: `PSP_TMUX=off` kill switch and `PSP_TMUX_APP` override.

### Fixed

- **pi-llama-think**: `buildLevelMap` no longer maps always-thinking `off`
  to `"off"` (rejected by templates) when accepted efforts are outside Pi's
  ladder.
- **qwen4-cjk-guard**: ban-list loading validates `count` against the id
  payload and rejects duplicates; unknown format / empty model list warn.
- **pi-notebook**: keyword stemming no longer strips the final `s` from
  `…us`/`…is` words (`status`, `basis`).

## v0.7.0

- pi-notebook: allow related paths outside the project.
- pi-llama-think: separate `llama-think` provider (built-in `llama.cpp`
  cannot be overridden); real per-level `reasoning_effort`.
- pi-context-bar: turn-growth head, audit fixes, preview pipeline.
- psp-tmux: pure bridge mirroring Pi's own status semantics.
