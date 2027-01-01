# Changelog

All notable changes to pi-0x1010. Format: one section per release, newest
first. Release process: [`docs/releasing.md`](./docs/releasing.md).

## v0.12.2 — 2027-01-01

- **pi-notebook**: `context_compact` terminates the run (`terminate: true`)
  so compaction actually runs on `agent_settled`; re-calls while pending are
  idempotent, context reminders stop while pending, and a new user prompt
  cancels a stale schedule. Previously the model looped on `handoff_update` /
  `context_compact` and compaction never fired.

## v0.11.1 — 2026-12-27

- **pi-notebook**: guard resolves symlinks (nearest existing ancestor) before
  matching notebook roots, so writes through a link into the notebook block
  and a link out of it cannot smuggle a write past the guard.
- **pi-notebook**: command handler tests for `/nb:init`, `/nb:remember`,
  `/nb:prefs`, `/nb:forget`.
- **pi-notebook**: `memory_search "handoff"` notes when a previous global
  handoff was superseded and kept as `handoff.previous.md`.

## v0.11.0 — 2026-12-27

- **pi-notebook**: `/nb:wrap` and `/nb:curate` replaced by skills
  (`wrap-notebook`, `curate-notebook`), so "wrap up" / "curate the notebook"
  load the process on demand. Wrap is explicit-request only, so band nudges
  keep their light handoff-only behavior. Executable commands (`/nb`,
  `/nb:init`, `/nb:remember`, `/nb:prefs`, `/nb:forget`) unchanged.

## v0.10.0 — 2026-12-27

- **pi-notebook**: global handoff outside projects. `handoff_update` and
  `context_compact` work with no project detected, using a single global
  handoff recorded with its working directory; resume notes, `memory_search
  "handoff"`, band nudges, and the status line all fall back to it. Project
  notebooks keep their own handoff and still require `/nb:init`.
- **pi-notebook**: `context_compact` description now tells the model to
  reconcile its todo list (mark finished work completed or clear it) before
  compacting — todo state persists across compaction while conversation
  context does not.

## v0.9.1 — 2026-12-27

- **pi-notebook**: recall ranking extracted to `search.ts` (`store.ts`
  898 → 679 lines); deduped `newestFirst`; removed trivial `counts` /
  `entryPreview` wrappers.
- **pi-notebook**: fix compaction race — `compactPending` now clears in
  `onComplete` before resuming, so a stale flag cannot re-trigger
  compaction; guard no longer fails open on `..foo` filenames; milestone
  nudges ignore `git commit --dry-run`.

## v0.9.0 — 2026-12-27

- **pi-notebook**: recall ranking is now BM25F (per-field TF saturation +
  length normalization, BM25 IDF) instead of binary presence with a
  max-field boost, plus a phrase bonus for adjacent query terms and a
  Porter-lite stemmer (`working`/`deploying` now match `work`/`deploy`).
  Eval fixture expanded (12 queries): Recall@3 1.00, irrelevant-injection
  rate 0.09.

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
