import { existsSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { entryHead, entryLabel, noteLines, stalenessCheckerFor } from "../format.ts";
import { formatHandoff } from "../inject.ts";
import type { Scope } from "../paths.ts";
import { locate, type Runtime } from "../runtime.ts";
import {
	type Entry,
	getEntry,
	type Handoff,
	parseRef,
	loadHandoff,
	searchEntries,
	preview,
	refreshIndex,
	loadMemories,
	diagnosticText,
} from "../store.ts";
import { callRow, text, textRow } from "./shared.ts";

export type ParsedQuery =
	| { mode: "all" }
	| { mode: "handoff" }
	| { mode: "refs"; refs: string[] }
	| { mode: "keywords"; words: string[] };

export function parseQuery(query: string): ParsedQuery {
	const trimmed = query.trim();
	if (trimmed === "*") {
		return { mode: "all" };
	}
	if (trimmed.toLowerCase() === "handoff") {
		return { mode: "handoff" };
	}
	const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
	if (tokens.length && tokens.every((t) => parseRef(t))) {
		return { mode: "refs", refs: tokens };
	}
	return { mode: "keywords", words: tokens };
}

interface SearchOutput {
	content: ReturnType<typeof text>;
	details: { refs: string[] };
}

async function readRefs(
	cwd: string,
	words: string[],
	scope: Scope | undefined,
	global: Scope,
): Promise<{ body: string; refs: string[] }> {
	const parsed = words.map(parseRef);
	const found: Entry[] = [];
	const missing: string[] = [];
	parsed.forEach((r, i) => {
		const s = r!.global ? global : scope;
		const entry = s ? getEntry(s, r!.id) : undefined;
		if (entry) {
			found.push(entry);
		} else {
			missing.push(words[i]);
		}
	});
	const checker = stalenessCheckerFor(cwd);
	const parts = await Promise.all(
		found.map(async (entry) =>
			[entryHead(entry), ...(await noteLines(checker, entry)), "", entry.body].join("\n"),
		),
	);
	if (missing.length) {
		parts.push(`Not found: ${missing.join(", ")}`);
	}
	return { body: parts.join("\n\n---\n\n"), refs: found.map(entryLabel) };
}

export function registerMemorySearch(rt: Runtime): void {
	rt.pi.registerTool({
		name: "memory_search",
		label: "Notebook",
		description:
			'Search current durable knowledge or read the handoff (project handoff inside a project, global handoff outside). Use keywords (including file paths), #tags, refs like "M3 ~M1" for full memories, "*" to browse, or "handoff".',
		promptSnippet:
			"memory_search: search or list the notebook, read entries by ref, or read the handoff",
		parameters: Type.Object({
			query: Type.String({
				description: 'Keywords, #tags, file paths, refs like "M3 ~M1", "*", or "handoff"',
			}),
			limit: Type.Optional(
				Type.Integer({
					minimum: 1,
					maximum: 100,
					description: "Max keyword results, default 8",
				}),
			),
		}),

		async execute(_id, args, _signal, _onUpdate, ctx): Promise<SearchOutput> {
			const { scope, global } = locate(ctx.cwd);
			const scopes = scope ? [scope, global] : [global];
			const collections = scopes.map((s) => {
				const loaded = loadMemories(s);
				refreshIndex(s, loaded);
				return loaded;
			});
			// Outside projects, the global handoff stands in for a project handoff.
			const loadedHandoff = loadHandoff(scope ?? global);
			const diagnostics = diagnosticText([
				...collections.flatMap((c) => c.diagnostics),
				...(loadedHandoff?.diagnostics ?? []),
			]);
			const resultText = (body: string) =>
				text([diagnostics, body].filter(Boolean).join("\n\n"));
			const handoff: Handoff | undefined = loadedHandoff?.handoff;
			const handoffRefs = handoff ? [`handoff ${handoff.goal}`] : [];
			const query = parseQuery(args.query);

			if (query.mode === "all") {
				const all = collections.flatMap((c) => c.entries);
				const list = all.length
					? all
							.map(
								(entry) =>
									`${entryHead(entry)}\n  ${entry.tags.map((t) => `#${t}`).join(" ")}\n  ${preview(entry)}`,
							)
							.join("\n\n")
					: "The notebook is empty.";
				return {
					content: resultText(
						handoff
							? `Handoff: ${handoff.goal}. Read it with memory_search "handoff".\n\n${list}`
							: list,
					),
					details: { refs: [...handoffRefs, ...all.map(entryLabel)] },
				};
			}
			if (query.mode === "handoff") {
				let body = scope
					? "No handoff for this project yet."
					: "No global handoff yet. Update one with handoff_update.";
				if (handoff) {
					body = formatHandoff(handoff);
					if (!scope && handoff.cwd && handoff.cwd !== ctx.cwd) {
						body = `${body}\n\nNote: this global handoff was written from ${handoff.cwd}; the current directory is ${ctx.cwd}.`;
					}
					// A single global slot overwrites on topic switch; say so when
					// a superseded handoff is on disk, so it is not silently lost.
					if (!scope && existsSync(join(global.dir, "handoff.previous.md"))) {
						body = `${body}\n\nNote: a previous global handoff was superseded and kept as handoff.previous.md.`;
					}
				}
				return {
					content: resultText(body),
					details: { refs: handoffRefs },
				};
			}
			if (query.mode === "refs") {
				const read = await readRefs(ctx.cwd, query.refs, scope, global);
				return { content: resultText(read.body), details: { refs: read.refs } };
			}

			const hits = searchEntries(scopes, query.words.join(" "), args.limit ?? 8, {
				entries: collections.flatMap((c) => c.entries),
			});
			const checker = stalenessCheckerFor(ctx.cwd);
			const results = await Promise.all(
				hits.map(async (hit) =>
					[
						entryHead(hit.entry),
						...(await noteLines(checker, hit.entry)),
						hit.snippet,
						`Matched: ${hit.matches.join(", ")}`,
					].join("\n"),
				),
			);
			const body = hits.length
				? `${results.join("\n\n")}\n\nPass refs to read entries in full.`
				: 'No matches. Try other keywords, or "*" to list every entry.';
			return {
				content: resultText(body),
				details: { refs: hits.map((hit) => entryLabel(hit.entry)) },
			};
		},

		renderCall(args, theme) {
			return callRow(theme, "search", theme.fg("dim", `"${args.query ?? ""}"`));
		},

		renderResult(result, { expanded }, theme) {
			const refs = (result.details as { refs?: string[] } | undefined)?.refs ?? [];
			if (refs.length === 0) {
				return textRow(theme.fg("dim", "no matches"));
			}
			const shown = expanded ? refs : refs.slice(0, 3);
			const lines = shown.map((r) => {
				const [tag, ...rest] = r.split(" ");
				return `${theme.fg("accent", tag)} ${theme.fg("muted", rest.join(" "))}`;
			});
			if (!expanded && refs.length > 3) {
				lines.push(theme.fg("dim", `… ${refs.length - 3} more`));
			}
			return textRow(lines.join("\n"));
		},
	});
}
