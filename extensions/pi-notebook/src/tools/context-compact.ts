import { Type } from "typebox";
import { locate, type Runtime } from "../runtime.ts";
import { readHandoff } from "../store.ts";
import { callRow, text, textRow } from "./shared.ts";

export function registerContextCompact(rt: Runtime): void {
	rt.pi.registerTool({
		name: "context_compact",
		label: "Notebook",
		description:
			"Compact the conversation once the handoff is current — the project handoff inside a project with a notebook, the global handoff outside projects. The handoff replaces earlier context, so update it first with handoff_update. Before compacting, also reconcile any todo list: mark finished work completed (or clear the list if all done) — todo state persists across compaction while conversation context does not, so a stale in_progress list would outlive the work it tracked. Call it alone, as the only tool in the response: it terminates the run, so compaction runs when the run settles and work resumes from the handoff. Never store session progress in the global notebook.",
		promptSnippet:
			"context_compact: alone, after updating the handoff (project or global) and reconciling the todo list (mark done work completed or clear it) — ends the run so compaction runs on settle",
		parameters: Type.Object({}),
		executionMode: "sequential",
		async execute(_id, _p, _signal, _onUpdate, ctx) {
			// Already scheduled (e.g. a mixed batch did not terminate): do not
			// re-validate — freshness/usage checks would throw after a few
			// turns and send the model back to update the handoff instead of
			// letting the run settle. Just terminate again.
			if (rt.session.compactPending) {
				return {
					content: text(
						"Compaction already scheduled. This result ends the run; compaction runs when it settles.",
					),
					details: {},
					terminate: true,
				};
			}
			if (!rt.session.cfg.handoffCompaction) {
				throw new Error(
					"handoffCompaction is disabled in notebook settings; enable it to use context_compact.",
				);
			}
			const { project, scope, global } = locate(ctx.cwd);
			if (project && !scope) {
				throw new Error("No project notebook. Run /nb:init first.");
			}
			if (!project && !readHandoff(global)) {
				throw new Error(
					"No global handoff yet. Update it first with handoff_update, then call context_compact.",
				);
			}
			const percent = ctx.getContextUsage()?.percent;
			if (percent == null) {
				throw new Error(
					"Context usage is unknown until the next response, usually because compaction just ran. Compaction is not needed; continue the work.",
				);
			}
			const bands = rt.session.cfg.contextBands;
			if (percent < (bands === false ? 0 : bands.save)) {
				throw new Error(
					`Context window is only ${Math.round(percent)}% full. Compaction is not needed; continue the work.`,
				);
			}
			if (!rt.session.handoffFresh()) {
				throw new Error(
					"Update the handoff with handoff_update first, then call context_compact.",
				);
			}
			rt.session.compactPending = true;
			return {
				content: text(
					"Compaction scheduled. This result ends the run — make no further tool calls; compaction runs when the run settles and work resumes from the handoff.",
				),
				details: {},
				// Without this the model gets a follow-up turn after the tool
				// result, keeps calling tools, and agent_settled (which runs
				// ctx.compact) never fires. Only takes effect when every tool
				// in the batch terminates, hence "call it alone".
				terminate: true,
			};
		},
		renderCall(_args, theme) {
			return callRow(theme, "compact", "");
		},
		renderResult(_result, _opts, theme) {
			return textRow(theme.fg("muted", "scheduled"));
		},
	});
}
