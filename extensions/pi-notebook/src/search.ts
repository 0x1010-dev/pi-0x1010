/**
 * Lexical recall: tokenization, Porter-lite stemming, BM25F ranking,
 * phrase bonus, and the recall gate. Pure functions over Entry data;
 * only `listAll` (via options.entries bypass) touches the filesystem.
 *
 * Kept separate from store.ts (persistence) so ranking can evolve
 * without touching file formats. Re-exported from store.ts for callers.
 */

import type { Scope } from "./paths.ts";
import type { Entry } from "./store.ts";
import { listAll, normalizeTags, preview, ref } from "./store.ts";

const STOPWORDS = new Set(
	"a an and are as at be but by can could do does for from had has have how i if in into is it its just let me my no not of on or our please should so some than that the their them then there these they this to too us use using was we what when where which while who why will with would you your".split(
		" ",
	),
);

const VOWELS = new Set(["a", "e", "i", "o", "u"]);

/** Porter measure: count vowel→consonant transitions ("work" = 1, "deploy" = 2). */
function measure(word: string): number {
	let m = 0;
	let prevVowel = false;
	for (const ch of word) {
		const vowel = VOWELS.has(ch);
		if (prevVowel && !vowel) m++;
		prevVowel = vowel;
	}
	return m;
}

/**
 * Porter-lite stemmer: steps 1a (plurals) and 1b (gerund/past) plus `-ly`,
 * nothing deeper. Deliberately conservative — it only needs query and
 * document terms to meet, not linguistic fidelity. Words with digits
 * (identifiers like `v2`) and short words pass through untouched.
 */
function stem(word: string): string {
	if (word.length <= 3 || /\d/u.test(word)) return word;
	// 1a: plurals
	if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
	if (/(sses|xes|zes)$/.test(word)) return word.slice(0, -2);
	if (word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
	// 1b: gerund / past
	if (word.endsWith("ing") || word.endsWith("ed")) {
		const base = word.slice(0, -(word.endsWith("ing") ? 3 : 2));
		if (base.length < 3 || measure(base) === 0) return word;
		if (/(ll|ss|zz)$/.test(base)) return base;
		if (/(dd|bb|cc|ff|gg|mm|nn|pp|rr|tt)$/.test(base)) return base.slice(0, -1);
		const last = base.at(-1) ?? "";
		const prev = base.at(-2) ?? "";
		const prevPrev = base.at(-3) ?? "";
		if (
			!/^[wyx]$/u.test(last) &&
			!VOWELS.has(last) &&
			VOWELS.has(prev) &&
			!VOWELS.has(prevPrev)
		) {
			return `${base}e`;
		}
		return base;
	}
	if (word.endsWith("ly") && word.length > 6) return word.slice(0, -2);
	return word;
}

/** Stemmed, stopword-filtered tokens in order, duplicates kept (for TF). */
function tokenize(text: string): string[] {
	return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
		.filter((t) => t.length > 1 && !STOPWORDS.has(t))
		.map(stem);
}

export function keywords(text: string): string[] {
	return [...new Set(tokenize(text))];
}

/** Whether `needle` occurs as a consecutive subsequence of `haystack`. */
function containsSequence(haystack: string[], needle: string[]): boolean {
	outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (haystack[i + j] !== needle[j]) continue outer;
		}
		return true;
	}
	return false;
}

export interface SearchHit {
	entry: Entry;
	score: number;
	snippet: string;
	matches: string[];
}

interface SearchOptions {
	exclude?: (entry: Entry) => boolean;
	entries?: Entry[];
}

export function searchEntries(
	scopes: Scope[],
	query: string,
	limit = 8,
	options: SearchOptions = {},
): SearchHit[] {
	const tags = normalizeTags(
		[...query.matchAll(/(?:^|\s)#([\p{L}\p{N}_.+/-]+)/gu)].map((match) => match[1]),
	);
	const terms = keywords(query.replace(/(?:^|\s)#[\p{L}\p{N}_.+/-]+/gu, " "));
	const paths = [
		...query.matchAll(/(?:^|\s)(\.?\/?[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)+)/gu),
	].map((match) => match[1].replace(/^\.\//, "").toLowerCase());
	if ((!terms.length && !tags.length) || !Number.isFinite(limit) || limit <= 0) {
		return [];
	}
	const entries = (options.entries ?? scopes.flatMap(listAll)).filter(
		(entry) => !options.exclude?.(entry) && tags.every((t) => entry.tags.includes(t)),
	);
	// BM25F: score each field separately (TF saturation + per-field length
	// normalization), sum with field weights. `sequence` keeps term order for
	// the phrase bonus; `counts` carries term frequency.
	interface RankField {
		name: string;
		weight: number;
		counts: Map<string, number>;
		length: number;
		sequence: string[];
	}
	const makeField = (name: string, weight: number, text: string): RankField => {
		const sequence = tokenize(text);
		const counts = new Map<string, number>();
		for (const token of sequence) counts.set(token, (counts.get(token) ?? 0) + 1);
		return { name, weight, counts, length: sequence.length, sequence };
	};
	const documents = entries.map((entry) => ({
		entry,
		fields: [
			makeField("title", 3, entry.title),
			makeField("tags", 4, entry.tags.join(" ")),
			makeField("paths", 3, (entry.files ?? []).join(" ")),
			makeField("content", 1, entry.body),
		],
	}));
	// Fields are built in fixed order: title, tags, paths, content.
	const fieldNames = ["title", "tags", "paths", "content"] as const;
	const avgLength = new Map<string, number>();
	fieldNames.forEach((name, index) => {
		avgLength.set(
			name,
			documents.reduce((sum, d) => sum + d.fields[index].length, 0) /
				Math.max(1, documents.length),
		);
	});
	const idf = new Map<string, number>();
	for (const term of terms) {
		const df = documents.filter((d) => d.fields.some((f) => f.counts.has(term))).length;
		// BM25 IDF: ~0 for terms in most documents, grows for rare ones.
		idf.set(term, Math.log(1 + (documents.length - df + 0.5) / (df + 0.5)));
	}
	const K1 = 1.2;
	const B = 0.75;
	const phrase = terms.length >= 2 ? terms : undefined;
	const hits: SearchHit[] = [];
	for (const { entry, fields } of documents) {
		let score = tags.length * 4;
		const matches = new Set<string>(tags.map((t) => `#${t}`));
		for (const path of paths) {
			const related = entry.files?.some((file) => {
				const normalized = file.replace(/^\.\//, "").replace(/\/$/, "").toLowerCase();
				return (
					normalized === path ||
					path.startsWith(`${normalized}/`) ||
					normalized.startsWith(`${path}/`)
				);
			});
			if (related || entry.body.toLowerCase().includes(path)) {
				score += 10;
				matches.add(`file:${path}`);
			}
		}
		for (const field of fields) {
			const avg = avgLength.get(field.name) ?? 0;
			for (const term of terms) {
				const tf = field.counts.get(term);
				if (!tf) continue;
				matches.add(`${field.name}:${term}`);
				const norm = avg > 0 ? 1 - B + (B * field.length) / avg : 1;
				score += field.weight * idf.get(term)! * ((tf * (K1 + 1)) / (tf + K1 * norm));
			}
			if (phrase && containsSequence(field.sequence, phrase)) {
				// Adjacent query terms beat scattered ones in the same field.
				score += field.weight * 1.5;
			}
		}
		if (!matches.size) {
			continue;
		}
		hits.push({ entry, score, matches: [...matches], snippet: preview(entry) });
	}
	return hits
		.sort(
			(a, b) =>
				b.score - a.score ||
				b.entry.date.localeCompare(a.entry.date) ||
				ref(a.entry).localeCompare(ref(b.entry)),
		)
		.slice(0, Math.floor(limit));
}

export function recall(
	scopes: Scope[],
	prompt: string,
	limit: number,
	exclude?: (entry: Entry) => boolean,
	entries?: Entry[],
): Entry[] {
	const hits = searchEntries(scopes, prompt, Number.MAX_SAFE_INTEGER, {
		exclude,
		entries,
	});
	const terms = keywords(prompt);
	const directPathHit = hits.some((hit) =>
		hit.matches.some((match) => match.startsWith("file:")),
	);
	return hits
		.filter((hit) => {
			if (directPathHit) {
				return hit.matches.some((match) => match.startsWith("file:"));
			}
			if (hit.matches.some((match) => match.startsWith("#"))) {
				return true;
			}
			const contentOnly = hit.matches.every((match) => match.startsWith("content:"));
			const matchedTerms = new Set(
				hit.matches.map((match) => match.slice(match.indexOf(":") + 1)),
			).size;
			const requiredTerms = contentOnly ? 2 : Math.min(2, terms.length);
			return matchedTerms >= requiredTerms;
		})
		.slice(0, Math.max(0, Math.floor(limit)))
		.map((hit) => hit.entry);
}
