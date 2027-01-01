import { NUDGE_TYPE, RECALL_BUDGET_CHARS } from "../constants.ts";
import {
	buildSnapshot,
	loadNotebook,
	notebookFingerprint,
	syncContextFile,
} from "../context-files.ts";
import { clip, entryLabel, noteLines, stalenessCheckerFor } from "../format.ts";
import { formatHandoff } from "../inject.ts";
import { locate, type Located, type Runtime } from "../runtime.ts";
import type { Session } from "../session.ts";
import { looksLikePreference, looksLikeResume, PREFERENCE_NUDGE } from "../signals.ts";
import { diagnosticText, readHandoff, recall, ref, refreshIndex, revision } from "../store.ts";

/** Hidden notes for the model: nudges, a resume handoff, or entries relevant to the prompt. */
export async function promptNotes(
	session: Session,
	{ scope, global }: Located,
	cwd: string,
	prompt: string,
	queued?: string,
	loaded?: ReturnType<typeof loadNotebook>,
): Promise<string[]> {
	const { cfg } = session;
	const notes: string[] = [];
	if (cfg.nudgeModel && looksLikePreference(prompt)) {
		notes.push(PREFERENCE_NUDGE);
	}
	if (cfg.nudgeModel && queued) {
		notes.push(queued);
	}

	if (!session.handoffShown && looksLikeResume(prompt)) {
		const handoff = loaded ? loaded.handoff : readHandoff(scope ?? global);
		if (handoff) {
			session.handoffShown = true;
			notes.push(
				`[pi-notebook] The prompt looks like resuming work. Full handoff${handoff.cwd ? ` (written from ${handoff.cwd})` : ""}:\n\n${formatHandoff(handoff)}`,
			);
		}
	}

	const hits = recall(
		scope ? [scope, global] : [global],
		prompt,
		cfg.autoRecall,
		(entry) => session.recalled.get(ref(entry)) === revision(entry),
		loaded ? [...loaded.projectEntries, ...loaded.globalEntries] : undefined,
	);
	if (hits.length) {
		let remaining = RECALL_BUDGET_CHARS;
		const entries: string[] = [];
		const checker = stalenessCheckerFor(cwd);
		for (const [index, entry] of hits.entries()) {
			const heading = [entryLabel(entry), ...(await noteLines(checker, entry))].join("\n");
			const allowance = Math.floor(remaining / (hits.length - index));
			if (heading.length + 80 > allowance) {
				continue;
			}
			const body = clip(entry.body, allowance - heading.length - 80);
			const more = body === entry.body ? "" : `\nRead ${ref(entry)} for the full memory.`;
			const rendered = `${heading}\n${body}${more}`;
			if (rendered.length + 2 > remaining) {
				continue;
			}
			entries.push(rendered);
			remaining -= rendered.length + 2;
			session.recalled.set(ref(entry), revision(entry));
		}
		if (!entries.length) {
			return notes;
		}
		notes.push(
			`[pi-notebook] Possibly relevant notebook entries. Use them if they apply, ignore them otherwise.\n\n${entries.join("\n\n")}`,
		);
	}
	return notes;
}

export function registerPromptEvents({ pi, session }: Runtime): void {
	pi.on("before_agent_start", async (event, ctx) => {
		const located = locate(ctx.cwd);
		const loaded = loadNotebook(located);
		const warnings = diagnosticText(loaded.diagnostics);
		if (warnings !== session.loadWarning) {
			session.loadWarning = warnings;
			if (warnings) {
				ctx.ui.notify(warnings, "warning");
			}
		}
		const fingerprint = notebookFingerprint(located, loaded);
		const notebookChanged = session.snapshotFingerprint !== fingerprint;
		if (session.snapshot && notebookChanged) {
			session.handoffShown = false;
		}
		if (
			!session.snapshot ||
			(!session.sectionsFrozen && (session.cfg.refreshSection === "turn" || notebookChanged))
		) {
			if (located.scope && loaded.local) {
				refreshIndex(located.scope, loaded.local);
			}
			refreshIndex(located.global, loaded.everywhere);
			session.snapshot = buildSnapshot(located, session.cfg, loaded);
			session.snapshotFingerprint = fingerprint;
		} else if (notebookChanged) {
			// Frozen session: acknowledge the content change without rebuilding, so
			// section bytes stay stable and the resume note is not re-triggered later.
			session.snapshotFingerprint = fingerprint;
		}
		const promptOptions = event.systemPromptOptions;
		promptOptions.sections.notebook = session.snapshot.section;
		for (const file of session.snapshot.files) {
			syncContextFile(promptOptions.contextFiles, file);
		}

		if (event.messageType === "user") {
			// A new human prompt redirects the run; a compaction scheduled
			// for the previous run must not fire after unrelated work.
			session.compactPending = false;
		}
		const suppress = session.suppressNudgeOnce;
		session.suppressNudgeOnce = false;
		const queued = session.pendingNudge;
		session.pendingNudge = undefined;
		if (suppress || event.messageType !== "user") {
			return;
		}

		const notes = await promptNotes(session, located, ctx.cwd, event.prompt, queued, loaded);
		if (notes.length === 0) {
			return;
		}
		return {
			message: {
				customType: NUDGE_TYPE,
				content: notes.join("\n\n"),
				display: false,
			},
		};
	});
}
