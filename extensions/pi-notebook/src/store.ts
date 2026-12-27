import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	unlinkSync,
	writeFileSync,
	renameSync,
	rmSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import type { Scope, ScopeKind } from "./paths.ts";
import { parseDocument, stringify } from "yaml";

// Ranking lives in search.ts; re-exported so existing callers/tests keep
// importing from store.ts.
export { keywords, recall, searchEntries } from "./search.ts";
export type { SearchHit } from "./search.ts";

export interface Entry {
	scope: ScopeKind;
	id: number;
	title: string;
	date: string;
	tags: string[];
	files?: string[];
	commit?: string;
	body: string;
	path: string;
}

/** Newest first: updated date descending, then higher ID wins ties. */
export const newestFirst = (a: Entry, b: Entry): number =>
	b.date.localeCompare(a.date) || b.id - a.id;

export function ref(entry: Pick<Entry, "scope" | "id">): string {
	return `${entry.scope === "global" ? "~" : ""}M${entry.id}`;
}

export function parseRef(text: string): { global: boolean; id: number } | undefined {
	const match = /^(~?)M([1-9]\d*)$/i.exec(text.trim());
	if (!match || !Number.isSafeInteger(Number(match[2]))) {
		return undefined;
	}
	return { global: match[1] === "~", id: Number(match[2]) };
}

export function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

export function slugify(text: string): string {
	return (
		text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 60)
			.replace(/-+$/, "") || "memory"
	);
}

export function normalizeTags(tags: string[]): string[] {
	return [
		...new Set(
			tags
				.map((t) =>
					t
						.trim()
						.replace(/^#+/, "")
						.toLowerCase()
						.replace(/[^\p{L}\p{N}_.+/-]+/gu, "-")
						.replace(/^-+|-+$/g, ""),
				)
				.filter(Boolean),
		),
	];
}

function parseFrontmatter(text: string): {
	meta: Record<string, unknown>;
	body: string;
} {
	const normalized = text.replace(/\r\n/g, "\n");
	const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized);
	if (!match) {
		if (normalized.startsWith("---\n")) {
			throw new Error("Unclosed metadata block.");
		}
		return { meta: {}, body: normalized.trim() };
	}
	const document = parseDocument(match[1], {
		schema: "core",
		uniqueKeys: true,
	});
	if (document.errors.length) {
		throw new Error(document.errors.map((error) => error.message).join("; "));
	}
	const meta: unknown = document.toJS({ maxAliasCount: 0 });
	if (meta === null) {
		return { meta: {}, body: match[2].trim() };
	}
	if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
		throw new Error("Metadata must be a YAML mapping.");
	}
	return {
		meta: Object.fromEntries(Object.entries(meta)),
		body: match[2].trim(),
	};
}

function renderFrontmatter(
	meta: Record<string, string | string[] | undefined>,
	body: string,
): string {
	const fields = Object.entries(meta).filter(([, v]) => v !== undefined && v !== "");
	return `${fields.length ? `---\n${stringify(Object.fromEntries(fields))}---\n\n` : ""}${body.trim()}\n`;
}

// All file writes go through atomicWrite (temp file + rename) so a crash or
// concurrent reader never sees a torn file — index, AGENTS.md and .gitignore
// updates included, not just memory entries.
function writeFile(path: string, content: string): void {
	atomicWrite(path, content);
}

function stringList(value: unknown, field: string, path: string): string[] {
	if (value === undefined) {
		return [];
	}
	if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
		throw new Error(`Invalid ${field} in ${path}: expected a YAML list of strings.`);
	}
	return value;
}

function scalar(value: unknown, field: string): string {
	if (value === undefined) {
		return "";
	}
	if (typeof value !== "string") {
		throw new Error(`Invalid ${field}: expected text.`);
	}
	return value;
}

export interface MemoryDiagnostic {
	path: string;
	reason: string;
}

export interface MemoryCollection {
	entries: Entry[];
	diagnostics: MemoryDiagnostic[];
	maxId: number;
}

export function diagnosticText(diagnostics: MemoryDiagnostic[]): string {
	return diagnostics.length
		? `Notebook files need repair (excluded from recall):\n${diagnostics.map((d) => `- ${d.path}: ${d.reason}`).join("\n")}`
		: "";
}

function writeEntry(entry: Entry): void {
	atomicWrite(
		entry.path,
		renderFrontmatter(
			{
				updated: entry.date,
				tags: entry.tags.length ? entry.tags : undefined,
				files: entry.files?.length ? entry.files : undefined,
				commit: entry.commit,
			},
			`# ${entry.title}\n\n${entry.body}`,
		),
	);
}

export function listAll(scope: Scope): Entry[] {
	return loadMemories(scope).entries;
}

export function loadMemories(scope: Scope): MemoryCollection {
	const entries: Entry[] = [];
	const diagnostics: MemoryDiagnostic[] = [];
	const ids = new Map<number, string[]>();
	let maxId = 0;
	const dir = join(scope.dir, "memories");
	if (!existsSync(dir)) {
		return { entries, diagnostics, maxId };
	}
	const names = readdirSync(dir).sort();
	for (const name of names) {
		if (!name.endsWith(".md")) {
			continue;
		}
		const match = /^(\d+)/.exec(name);
		if (!match) {
			continue;
		}
		const id = Number(match[1]);
		if (Number.isSafeInteger(id) && id > 0) {
			maxId = Math.max(maxId, id);
			ids.set(id, [...(ids.get(id) ?? []), name]);
		}
	}
	for (const name of names) {
		if (!name.endsWith(".md")) {
			continue;
		}
		const match = /^(\d+)-.*\.md$/.exec(name);
		const path = join(dir, name);
		try {
			if (!match) {
				throw new Error("Expected a numeric filename such as 0001-topic.md.");
			}
			const id = Number(match[1]);
			if ((ids.get(id)?.length ?? 0) > 1) {
				throw new Error(`Duplicate memory ID M${id}; repair all files with this ID.`);
			}
			const { meta, body } = parseFrontmatter(readFileSync(path, "utf8"));
			const heading = /^# ([^\n]+)\n?([\s\S]*)$/.exec(body);
			if (!heading || !heading[1].trim() || !Number.isSafeInteger(id) || id < 1) {
				throw new Error(
					`Invalid memory ${path}: expected a numeric filename and a # title.`,
				);
			}
			entries.push({
				scope: scope.kind,
				id,
				path,
				title: heading[1].trim(),
				body: heading[2].trim(),
				date: scalar(meta.updated, "updated"),
				tags: normalizeTags(stringList(meta.tags, "tags", path)),
				files: stringList(meta.files, "files", path),
				commit: scalar(meta.commit, "commit") || undefined,
			});
		} catch (error) {
			if (!(error instanceof Error)) {
				throw error;
			}
			diagnostics.push({ path, reason: error.message });
		}
	}
	return { entries: entries.sort((a, b) => a.id - b.id), diagnostics, maxId };
}

function readCounter(scope: Scope): number | undefined {
	if (!existsSync(join(scope.dir, ".next-id"))) return undefined;
	const raw = Number(readFileSync(join(scope.dir, ".next-id"), "utf8").trim());
	return Number.isSafeInteger(raw) && raw >= 1 ? raw : undefined;
}

/**
 * Serialize ID allocation across processes with a lock directory (`mkdir` is
 * atomic). Held only for the counter read-modify-write, never while writing
 * the entry itself. A lock older than 30s is presumed abandoned (crashed
 * allocator) and stolen; a fresh lock is waited on briefly.
 */
function withAllocationLock<T>(scope: Scope, fn: () => T): T {
	const lock = join(scope.dir, ".alloc.lock");
	mkdirSync(scope.dir, { recursive: true });
	for (let attempt = 0; attempt < 200; attempt++) {
		try {
			mkdirSync(lock);
			try {
				return fn();
			} finally {
				rmSync(lock, { recursive: true, force: true });
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
			try {
				if (Date.now() - statSync(lock).mtimeMs > 30_000) {
					rmSync(lock, { recursive: true, force: true });
					continue;
				}
			} catch {
				// Lock vanished between attempts; retry immediately.
				continue;
			}
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
		}
	}
	throw new Error("Timed out waiting for another process to finish allocating a memory ID.");
}

function reserveId(scope: Scope, allocate = true, collection = loadMemories(scope)): number {
	// A missing or torn counter self-heals from the file scan, which is the
	// authoritative source of the highest existing ID.
	return withAllocationLock(scope, () => {
		const id = Math.max(readCounter(scope) ?? 0, collection.maxId + 1);
		if (!Number.isSafeInteger(id + 1)) {
			throw new Error("Memory ID counter exhausted.");
		}
		atomicWrite(join(scope.dir, ".next-id"), `${allocate ? id + 1 : id}\n`);
		return id;
	});
}

export function getEntry(
	scope: Scope,
	id: number,
	loaded = loadMemories(scope),
): Entry | undefined {
	const invalid = loaded.diagnostics.filter(
		(d) => Number(/^(\d+)/.exec(d.path.split("/").at(-1) ?? "")?.[1]) === id,
	);
	if (invalid.length) {
		throw new Error(diagnosticText(invalid));
	}
	return loaded.entries.find((entry) => entry.id === id);
}

export interface MemoryMeta {
	tags?: string[];
	files?: string[];
	commit?: string;
}

export function saveEntry(
	scope: Scope,
	title: string,
	body: string,
	meta: MemoryMeta = {},
	now = new Date(),
	collection = loadMemories(scope),
): Entry {
	if (!title.trim() || !body.trim()) {
		throw new Error("A memory needs a title and content.");
	}
	const id = reserveId(scope, true, collection);
	const cleanTitle = oneLine(title);
	const entry: Entry = {
		scope: scope.kind,
		id,
		title: cleanTitle,
		body: body.trim(),
		date: now.toISOString(),
		tags: normalizeTags(meta.tags ?? []),
		files: meta.files,
		commit: meta.commit,
		path: join(
			scope.dir,
			"memories",
			`${String(id).padStart(4, "0")}-${slugify(cleanTitle)}.md`,
		),
	};
	writeEntry(entry);
	collection.entries.push(entry);
	collection.maxId = id;
	refreshIndex(scope, collection);
	return entry;
}

export function updateEntry(
	scope: Scope,
	id: number,
	patch: MemoryMeta & { title?: string; body?: string },
	now = new Date(),
	collection = loadMemories(scope),
): Entry {
	const entry = getEntry(scope, id, collection);
	if (!entry) {
		throw new Error(`M${id} not found.`);
	}
	if (
		(patch.title !== undefined && !patch.title.trim()) ||
		(patch.body !== undefined && !patch.body.trim())
	) {
		throw new Error("A memory needs a title and content.");
	}
	const updated: Entry = {
		...entry,
		title: patch.title === undefined ? entry.title : oneLine(patch.title),
		body: patch.body === undefined ? entry.body : patch.body.trim(),
		tags: patch.tags === undefined ? entry.tags : normalizeTags(patch.tags),
		files: patch.files ?? entry.files,
		commit: patch.commit ?? entry.commit,
		date: now.toISOString(),
	};
	writeEntry(updated);
	const index = collection.entries.indexOf(entry);
	if (index >= 0) {
		collection.entries.splice(index, 1, updated);
	}
	refreshIndex(scope, collection);
	return updated;
}

export function deleteEntry(scope: Scope, id: number): void {
	const entry = getEntry(scope, id);
	if (!entry) {
		throw new Error(`M${id} not found.`);
	}
	// Reserve above every existing ID before removing a file, including converted notebooks.
	reserveId(scope, false);
	unlinkSync(entry.path);
	refreshIndex(scope);
}

export function revision(entry: Entry): string {
	return createHash("sha1")
		.update(
			JSON.stringify([
				entry.path,
				entry.title,
				entry.body,
				entry.tags,
				entry.files,
				entry.commit,
			]),
		)
		.digest("hex");
}

export function preview(entry: Pick<Entry, "body">, max = 240): string {
	const first = entry.body.trim().split(/\n\s*\n/)[0] ?? "";
	const flat = oneLine(first);
	if (flat.length <= max) {
		return flat;
	}
	const end = flat.lastIndexOf(" ", max - 3);
	return `${flat.slice(0, end > max / 2 ? end : max - 3)}...`;
}

export function markdownText(text: string): string {
	return oneLine(text).replace(/([\\`*_[\]<>#!|])/g, "\\$1");
}

export function refreshIndex(scope: Scope, collection = loadMemories(scope)): void {
	if (!existsSync(scope.dir)) {
		return;
	}
	const { entries, diagnostics } = collection;
	const lines = [
		"# Notebook",
		"",
		"Durable knowledge for future work. Edit memory files freely; this index is generated.",
		"",
	];
	if (existsSync(handoffPath(scope))) {
		lines.push("[Current handoff](handoff.md)", "");
	}
	if (!entries.length) {
		lines.push("No memories yet.");
	}
	if (diagnostics.length) {
		lines.push(
			"## Files needing repair",
			"",
			...diagnostics.map((d) => `- ${markdownText(d.path)}: ${markdownText(d.reason)}`),
			"",
		);
	}
	for (const entry of entries) {
		const link = relative(scope.dir, entry.path).split("/").map(encodeURIComponent).join("/");
		lines.push(
			`## [${ref(entry)}: ${markdownText(entry.title)}](${link})`,
			"",
			markdownText(preview(entry)),
			"",
		);
		if (entry.tags.length) {
			lines.push(entry.tags.map((t) => `#${markdownText(t)}`).join(" "), "");
		}
		if (entry.files?.length) {
			const paths = entry.files.map((f) => {
				if (!scope.project) {
					return `\`${f}\``;
				}
				const target = relative(scope.dir, join(scope.project.root, f))
					.split("/")
					.map(encodeURIComponent)
					.join("/");
				return `[${markdownText(f)}](${target})`;
			});
			lines.push(`Related: ${paths.join(", ")}`, "");
		}
		if (entry.commit) {
			lines.push(
				`Code baseline: ${markdownText(entry.commit)} (not verified by this index).`,
				"",
			);
		}
	}
	const content = `${lines.join("\n").trim()}\n`;
	const path = join(scope.dir, "README.md");
	if (!existsSync(path) || readFileSync(path, "utf8") !== content) {
		writeFile(path, content);
	}
}

export const MANAGED_START = "<!-- pi-notebook:start -->";
export const MANAGED_END = "<!-- pi-notebook:end -->";
export type RuleKind = "preference" | "convention";
export const RULE_HEADING: Record<RuleKind, string> = {
	preference: "## Preferences",
	convention: "## Conventions",
};

export function readManaged(file: string): string[] {
	if (!existsSync(file)) {
		return [];
	}
	const content = readFileSync(file, "utf8");
	const start = content.indexOf(MANAGED_START);
	const end = content.indexOf(MANAGED_END);
	if (start < 0 || end < start) {
		return [];
	}
	return content
		.slice(start + MANAGED_START.length, end)
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2));
}

export function appendManaged(file: string, heading: string, text: string): boolean {
	const lines = readManaged(file);
	if (lines.includes(oneLine(text))) {
		return false;
	}
	replaceManaged(file, heading, [...lines, oneLine(text)]);
	return true;
}

export function replaceManaged(file: string, heading: string, lines: string[]): void {
	const clean = lines.map(oneLine).filter(Boolean);
	const content = existsSync(file) ? readFileSync(file, "utf8") : "";
	const start = content.indexOf(MANAGED_START);
	const end = content.indexOf(MANAGED_END);
	const block = [
		MANAGED_START,
		"<!-- Managed by pi-notebook. Edit with /nb:remember or /nb:prefs. -->",
		...clean.map((line) => `- ${line}`),
		MANAGED_END,
	].join("\n");
	if (start >= 0 && end > start) {
		writeFile(
			file,
			`${content.slice(0, start)}${block}${content.slice(end + MANAGED_END.length)}`,
		);
	} else if (clean.length) {
		writeFile(
			file,
			`${content.trimEnd()}${content.trim() ? "\n\n" : ""}${heading}\n\n${block}\n`,
		);
	}
}

export interface Handoff {
	goal: string;
	status: string;
	nextSteps: string[];
	blockers: string[];
	notes: string;
	updated: string;
	/** Directory the handoff was written from (global handoffs only). */
	cwd?: string;
}

// `cwd` is frontmatter-only provenance, never a body section.
const HANDOFF_SECTIONS: [Exclude<keyof Handoff, "cwd">, string][] = [
	["goal", "Goal"],
	["status", "Status"],
	["nextSteps", "Next actions"],
	["blockers", "Blockers"],
	["notes", "Notes"],
];

export function handoffPath(scope: Scope): string {
	return join(scope.dir, "handoff.md");
}

function parseHandoffFile(path: string): Handoff {
	const { meta, body } = parseFrontmatter(readFileSync(path, "utf8"));
	const handoff: Handoff = {
		goal: "",
		status: "",
		nextSteps: [],
		blockers: [],
		notes: "",
		updated: scalar(meta.updated, "updated"),
	};
	const cwd = scalar(meta.cwd, "cwd");
	if (cwd) {
		handoff.cwd = cwd;
	}
	for (const part of body.split(/^## /m).slice(1)) {
		const newline = part.indexOf("\n");
		const title = (newline < 0 ? part : part.slice(0, newline)).trim();
		const content = newline < 0 ? "" : part.slice(newline + 1).trim();
		const key = HANDOFF_SECTIONS.find(([, t]) => t === title)?.[0];
		if (key === "nextSteps" || key === "blockers") {
			handoff[key] = content
				.split("\n")
				.map((l) => l.replace(/^\s*-\s*/, "").trim())
				.filter(Boolean);
		} else if (key && key !== "updated") {
			handoff[key] = content;
		}
	}
	return handoff;
}

function parseHandoff(scope: Scope): Handoff | undefined {
	if (!existsSync(handoffPath(scope))) {
		return undefined;
	}
	return parseHandoffFile(handoffPath(scope));
}

export function loadHandoff(scope: Scope): {
	handoff?: Handoff;
	diagnostics: MemoryDiagnostic[];
} {
	try {
		return { handoff: parseHandoff(scope), diagnostics: [] };
	} catch (error) {
		if (!(error instanceof Error)) {
			throw error;
		}
		return {
			diagnostics: [{ path: handoffPath(scope), reason: error.message }],
		};
	}
}

export function readHandoff(scope: Scope): Handoff | undefined {
	return loadHandoff(scope).handoff;
}

function renderHandoffSections(handoff: Handoff): string {
	const sections = ["# Current handoff"];
	for (const [key, title] of HANDOFF_SECTIONS) {
		const value = handoff[key];
		if (Array.isArray(value)) {
			if (value.length) {
				sections.push(`## ${title}\n\n${value.map((v) => `- ${oneLine(v)}`).join("\n")}`);
			}
		} else if (value.trim()) {
			sections.push(`## ${title}\n\n${value.trim()}`);
		}
	}
	return sections.join("\n\n");
}

export function writeHandoff(scope: Scope, handoff: Handoff): void {
	const path = handoffPath(scope);
	ensureHandoffIgnore(scope);
	if (existsSync(path)) {
		atomicWrite(join(scope.dir, "handoff.previous.md"), readFileSync(path, "utf8"));
	}
	const meta: Record<string, string> = { updated: handoff.updated };
	if (handoff.cwd) {
		meta.cwd = handoff.cwd;
	}
	atomicWrite(path, renderFrontmatter(meta, renderHandoffSections(handoff)));
	refreshIndex(scope);
}

export function atomicWrite(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temporary, content, { flag: "wx" });
		renameSync(temporary, path);
	} finally {
		rmSync(temporary, { force: true });
	}
}

export function initScope(scope: Scope): void {
	mkdirSync(join(scope.dir, "memories"), { recursive: true });
	ensureHandoffIgnore(scope);
	refreshIndex(scope);
}

function ensureHandoffIgnore(scope: Scope): void {
	if (scope.mode === "repo") {
		const path = join(scope.dir, ".gitignore");
		const current = existsSync(path) ? readFileSync(path, "utf8") : "";
		const missing = ["handoff.md", "handoff.previous.md", "handoff.*.tmp"].filter(
			(line) => !current.split("\n").includes(line),
		);
		if (missing.length) {
			writeFile(
				path,
				`${current}${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`,
			);
		}
	}
}
