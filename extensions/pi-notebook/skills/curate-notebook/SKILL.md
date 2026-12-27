---
name: curate-notebook
description: Reconcile, verify and clean up pi-notebook memories and rules. Use when the user asks to curate, clean up, reconcile, or verify the notebook, or when memories have drifted, duplicated, or contradicted each other.
---

# Curate the notebook

Turn the notebook into useful current knowledge, not a historical record.
Use notebook tools (`memory_search`, `memory_save`, `memory_delete`) for every
change. Work in this order:

1. **Browse.** `memory_search "*"` for the active memories, then read related
   memories in full by ref.
2. **Verify.** Check claims against current code, docs, or other evidence you
   actually consult. Do not claim verification you did not perform.
3. **Reconcile.** Keep each memory a complete current account of one coherent
   topic, not a changelog. Update an existing memory by ref when appropriate.
   When correcting a claim, reconcile related memories that repeat it; preserve
   still-current knowledge before deleting a mixed-topic memory. Resolve
   contradictions across active memories — remove incorrect explanations rather
   than preserving them inside a corrected lesson.
4. **Merge and split.** Merge overlapping topics by updating the clearest
   memory into a complete current account *before* using `memory_delete` on
   redundant entries. Deletion is permanent and requires confirmation; no
   notebook history is kept. Split independently changing topics when needed.
5. **Rules.** Keep rules short and limited to explicit user instructions. Flag
   questionable rules for the user rather than adding more.

## Admission and writing

Keep only knowledge that changes a future action, prevents a likely mistake,
or avoids costly rediscovery. Skip what existing docs already explain. Saving
nothing is fine. Put the useful conclusion first, followed by concise reasons
and evidence. Distinguish observed facts and user decisions from hypotheses.
Optional tags and related files help retrieval; reuse existing tags where
useful.

## Scope

- Inside a project with a notebook, curate project and global memories, and
  reconcile the project handoff against what is actually known if it is
  inconsistent. Do not guess progress.
- Outside a project, curate global memories only. Keep them durable and useful
  across projects; never add current-session or project-specific progress to
  global memory. Reconcile the global handoff against what is actually known
  if it is inconsistent.

Reply with a short summary and any unresolved uncertainty.
