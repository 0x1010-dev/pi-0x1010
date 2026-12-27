---
name: wrap-notebook
description: Wrap up the session into pi-notebook — save durable knowledge and reconcile the handoff. Use only when the user explicitly asks to wrap up, save progress, or finish the session. Do not use it for pi-notebook band nudges or handoff reminders; those ask for a handoff update only.
---

# Wrap up this session

User-initiated only: this is for an explicit wrap-up request, not for band
nudges that merely suggest updating the handoff. Preserve what the next
session needs, and nothing else. Use notebook tools
(`memory_save`, `handoff_update`) for every change.

## Decide what is worth saving

Keep only knowledge that changes a future action, prevents a likely mistake,
or avoids costly rediscovery. Skip what existing docs already explain. Saving
nothing is fine. Lasting rules require explicit user intent, not an inferred
coding preference.

Put the useful conclusion first, followed by concise reasons and evidence.
Distinguish observed facts and user decisions from hypotheses. Optional tags
and related files help retrieval; reuse existing tags where useful. Keep each
memory a complete current account of one coherent topic, not a changelog;
update an existing memory by ref when appropriate.

## Then, by mode

- **In a project with a notebook:** update the handoff to a consistent
  snapshot of unfinished work — goal, status, next actions, blockers. Reconcile
  and clear completed or obsolete items. Do not copy the session log into it.
- **In a project without a notebook:** do not save temporary progress
  globally. Tell the user that `/nb:init` is needed before a handoff can be
  saved.
- **Outside any project:** global memories must be durable and apply across
  projects. Never save this session's task, progress, plans, blockers,
  transcript, or project-specific details globally; if nothing independently
  useful across projects remains, save nothing. Session progress goes into the
  global handoff instead.

Reply briefly with what changed, or say nothing needed saving.
