import { Type } from "typebox";
import { locate, type Runtime } from "../runtime.ts";
import { readHandoff } from "../store.ts";
import { callRow, text, textRow } from "./shared.ts";

export function registerContextCompact(rt: Runtime): void {
	rt.pi.registerTool({
		name: "context_compact",
		label: "Notebook",
		description:
			"Compact the conversation once the handoff is current — the project handoff inside a project with a notebook, the global handoff outside projects. The handoff replaces earlier context, so update it first with handoff_update. Before compacting, also reconcile any todo list: mark finished work completed (or clear the list if all done) — todo state persists across compaction while conversation context does not, so a stale in_progress list would outlive the work it tracked. Compaction runs after this response ends; work resumes from the handoff. Never store session progress in the global notebook.",
		promptSnippet:
			"context_compact: after updating the handoff (project or global) and reconciling the todo list (mark done work completed or clear it)",
		parameters: Type.Object({}),
		executionMode: "sequential",
		async execute(_id, _p, _signal, _onUpdate, ctx) {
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
					"Compaction scheduled. End your response now; work resumes from the handoff.",
				),
				details: {},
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
