import { NUDGE_TYPE } from "../constants.ts";
import { locate, type Runtime } from "../runtime.ts";
import { bandText, MILESTONE_NUDGE, NO_HANDOFF_MILESTONE_NUDGE } from "../signals.ts";
import { readHandoff } from "../store.ts";

export function registerTurnEvents({ pi, session, refreshStatus }: Runtime): void {
	pi.on("turn_end", async (event, ctx) => {
		const percent = ctx.getContextUsage()?.percent ?? 0;
		const milestone = session.endTurn({ contextPercent: percent });
		const { scope, global } = locate(ctx.cwd);
		refreshStatus(ctx);
		const { cfg } = session;
		if (!cfg.nudgeModel || session.compactPending) {
			// Already scheduled to compact on settle: no new band/milestone
			// instructions — they only keep the run (and the loop) alive.
			// Skip crossBand too, so the band is still fresh if the run
			// continues after a user prompt cancels the schedule.
			return;
		}
		const band = session.crossBand(percent);
		// A handoff is usable outside projects too: the global handoff.
		const handoff = !!scope || !!readHandoff(global);
		const notes: string[] = [];
		if (band !== undefined) {
			notes.push(
				bandText(percent, band, {
					handoff,
					compactTool: cfg.handoffCompaction && handoff,
				}),
			);
		}
		if (milestone) {
			notes.push(handoff ? MILESTONE_NUDGE : NO_HANDOFF_MILESTONE_NUDGE);
		}
		if (!notes.length) {
			return;
		}
		const content = notes.join("\n\n");
		// A final turn has no next request in this run, so defer to the next prompt.
		if (event.toolResults.length === 0) {
			session.pendingNudge = content;
			return;
		}
		return {
			entries: [
				{
					type: "custom_message",
					customType: NUDGE_TYPE,
					content,
					display: false,
				},
			],
		};
	});

	pi.on("agent_end", async (_event, ctx) => {
		refreshStatus(ctx);
	});
}
