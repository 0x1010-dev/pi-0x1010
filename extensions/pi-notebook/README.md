# pi-notebook

A plain-Markdown memory for [Pi](https://github.com/earendil-works/pi) that the model
reads and writes itself. No embeddings, no background model calls, no database.
Every file can be opened and edited by hand.

## What it keeps

Three things, kept separate on purpose:

- **Rules** — short instructions you confirm, e.g. "use pnpm, not npm". Rules live
  in a managed section of `AGENTS.md` and are always available.
- **Memories** — durable knowledge that changes a future action: a verified fix, a
  quirk of a tool, a decision and why. Conclusion first, no templates or categories.
- **Handoff** — one snapshot of unfinished work: goal, status, next actions, and
  optional blockers and notes. It is how work survives a compaction or a new
  session.

Saving nothing is fine. A good memory prevents a mistake or avoids re-learning
something; routine activity and duplicates of your docs are not memories.

Example memory:

```markdown
---
updated: 2026-11-02T16:00:00.000Z
tags: ["braille", "ratatui"]
files: ["src/tui/spark.rs"]
commit: a1b2c3d
---

# Braille rendering

Use the library's canonical dot table rather than a custom bit formula.

The renderer's mask tests cover the standard left and right columns.
```

## Where files live

A project notebook:

```text
.pi/notebook/
  README.md               generated index — do not edit by hand
  handoff.md              current work snapshot (git-ignored)
  handoff.previous.md     one recovery copy (git-ignored, never recalled)
  memories/
    0001-braille-rendering.md
    0002-deployment-verification.md
```

The global notebook lives at `~/.pi/agent/pi-notebook/global/` with the same layout.
Global rules go in `~/.pi/agent/AGENTS.md`.

Memory IDs come from filenames (`0001-...` → `M1`). The body is plain Markdown; the
frontmatter is small and optional. A file that fails to parse is excluded, reported
in the status line and search results, and its ID stays reserved — repair the file
and it comes back. Writes are atomic: a failed replacement leaves the old file
intact. This is not a backup strategy; keep your own.

## Modes: what happens where

The extension behaves differently depending on where you are. This is the whole
story:

| Situation | Memories | Handoff | Compaction |
| --- | --- | --- | --- |
| **In a repo, notebook initialized** | Project memories, plus global ones | Project handoff | Uses the project handoff |
| **In a repo, no notebook yet** | Global saves ask first; a project-only save offers to create the notebook | Blocked — run `/nb:init` first | Blocked until initialized |
| **Outside any repo** | Global only, with confirmation | One global handoff, stamped with the directory it was written from | Uses the global handoff |

`local` storage puts the project layout under `~/.pi/agent/pi-notebook/projects/`
instead of the repo, for when you do not want notebook files in the working tree.
`/nb:init [repo|local]` creates one; a project is a git root or a directory that
already has a notebook.

Rules of the road, whatever the mode:

- Global memories and rules always ask for your confirmation, every time. You can
  save globally, keep a project-only copy, or reject. Global refs look like `~M1`.
- Current-session progress never goes into a memory. It goes into the handoff for
  the mode you are in.
- Global memories cannot point at project files; `files` only makes sense in a
  project.
- Secret-looking values are rejected.

## How it works day to day

**Injection.** At session start the model sees the applicable rules and a short
index of memory titles (bounded by `injectBudgetTokens`). By default this snapshot
stays byte-stable for the session, so saving a memory never busts the prompt cache;
changes apply at the next session or compaction.

**Recall.** Relevant memories are attached to your prompts automatically (up to
`autoRecall` of them). A resume-like prompt ("where did we leave off?") also
supplies the full handoff, once per session or compaction cycle.

**Nudges.** Occasionally the model is reminded, quietly, at commits and as the
context window fills: save something durable (40%), update the handoff (55%),
compact at the next clean stopping point (70%). Every nudge explicitly allows
saving nothing. There is no automatic extraction or verification by another model.

**Compaction.** With `handoffCompaction` on (the default), compaction replaces the
conversation with the handoff instead of an LLM summary; Pi keeps its recent-message
tail. The model calls `context_compact` only when the handoff was updated this
session (within `handoffStaleTurns` turns) and usage has reached the first band.
Before compacting it reconciles the todo list, since todos survive compaction
while context does not. If Pi compacts on its own while the handoff is stale, the
handoff is still used and marked as possibly out of date. Auto-continue stops when
the handoff has no next steps or after `maxCompactCycles`.

**Guard.** The model is told to use notebook tools for writes. With `guard` on,
direct `edit`/`write` calls to notebook files are blocked, and edits to
`AGENTS.md` that change the managed section produce a warning. This is a nudge,
not a sandbox: shell commands are not inspected.

## Tools

The model uses these; you do not call them directly, but you will see them in the
transcript.

### `memory_save`

New memory needs only `title` and `content`. Pass `ref: "M1"` to update one;
omitted fields keep their values, and replacements should be a complete current
account, not a changelog. `tags` and project-relative `files` are optional.
`scope: "global"` and `kind: "rule"` work as described in the modes table. A
similar existing title never blocks a save — related memories are only advisory.

### `memory_search`

- Keywords, including paths: `"braille renderer"`, `"src/tui/spark.rs"`
- Tags: `"#braille #ratatui"` requires both; ordinary words also match tags
- Refs: `"M1 ~M2"` reads memories in full
- `"*"` browses everything; `"handoff"` reads the full handoff

Ranking weighs how rare a word is and where it matched — titles, tags and paths
count more than body text. Code-linked memories warn when their related paths
have changed since the saved baseline.

### `handoff_update`

Replaces the whole handoff snapshot: `goal`, `status`, `next_steps` are required;
`blockers` and `notes` are cleared when omitted, so stale fragments never linger.
The previous file is kept verbatim as `handoff.previous.md` (one copy only); to
recover, copy it back manually before the next update overwrites it.

### `memory_delete`

Permanent, after your confirmation. No archive, no undo — recovery means Git or
your own backup. Deleted IDs are never reused. Prefer `memory_save` to fix
knowledge over deleting it.

## Commands

| Command | Purpose |
| --- | --- |
| `/nb` | Browse Overview, Memories, Global and Rules |
| `/nb:init [repo\|local]` | Create a notebook for this project |
| `/nb:remember <text>` | Add a rule without going through the model |
| `/nb:prefs` | Edit rules |
| `/nb:forget M1 [reason]` | Delete memories permanently, after confirmation |

`/nb` loads memories once per opening; reopen it after hand edits to refresh.

Two prompt-driven workflows ship as skills instead of commands, so they load
only when needed. Say "wrap up" or "curate the notebook" and the model follows
the skill's process; `/skill:wrap-notebook` and `/skill:curate-notebook` force
them. Wrap saves durable knowledge and reconciles the handoff at the end of a
session. Curate browses the whole notebook, verifies claims, merges duplicates,
and deletes obsolete memories.

## Settings

Under `notebook` in `~/.pi/agent/settings.json`:

```json
{
  "storage": "repo",
  "injectBudgetTokens": 1500,
  "globalIndexLimit": 20,
  "nudgeCooldownTurns": 16,
  "contextBands": { "save": 40, "handoff": 55, "compact": 70 },
  "nudgeModel": true,
  "guard": true,
  "refreshSection": "session",
  "freezeSection": true,
  "autoRecall": 3,
  "statusPlacement": "aboveEditor",
  "handoffCompaction": true,
  "handoffStaleTurns": 5,
  "maxCompactCycles": 20
}
```

`autoRecall: 0` disables automatic recall. `contextBands: false` disables the
context reminders (not `context_compact` or milestone nudges). `freezeSection:
false` rebuilds the prompt snapshot whenever notebook content changes.
Thresholds must satisfy `0 < save < handoff < compact <= 100`; invalid values
fall back to defaults. Token budgets are approximate (four characters per token).

## Breaking format change

The previous decision/lesson/note collections and D/L/N refs are not read by this
version. There is no automatic migration. Recreate or deliberately convert useful
current knowledge into `memories/`; preserve old files separately if their history
matters. The handoff format and tool arguments changed too.

### One-off staged converter

Preview without writing:

```sh
npm run migrate -- --source /path/to/project/.pi/notebook
```

Write a separate staging directory (it must not already exist):

```sh
npm run migrate -- \
  --source /path/to/project/.pi/notebook \
  --rules /path/to/project/AGENTS.md \
  --output /path/to/notebook-review \
  --write
```

Use `--scope global` for a global notebook. Convert project and global notebooks
separately; cross-scope references are flagged for manual reconciliation. The
source is never modified.

Staging contains `notebook/` (active entries in the new format, plus translated
handoff and index), `originals/` (verbatim legacy material — not a full backup),
`reference-map.json`, `provenance.json`, and `REVIEW.md`. The converter preserves
content, dates and code baselines; it does not invent tags, verify claims, merge
topics, or install rules. Read `REVIEW.md`, curate by topic, verify useful claims,
and back up the live notebook independently before installing anything manually.
Nothing is activated automatically.

## Development and evaluation

```sh
# from the pi-0x1010 repo root
npm install
npm run check
```

Tests cover storage, registered tools, hand edits, confirmed deletion, recall
delivery, compaction, budgets and browser rendering, plus a small synthetic
retrieval check (Recall@3 >= 0.90, irrelevant-injection rate <= 0.20). That is a
regression check, not a model benchmark: lexical retrieval still misses
paraphrases with no shared words, and it cannot resolve contradictory knowledge
itself.

For local-model evaluation, compare no notebook, handoff only, and the complete
extension on real future tasks. Measure avoided mistakes, rediscovery, irrelevant
injections and bookkeeping calls — not the number of memories.
