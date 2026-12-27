/**
 * CJK ban-list parsing.
 *
 * The ban list JSON is generated offline from the model's GGUF tokenizer (see
 * docs/qwen4-cjk-ban-plan.md step 1). Header fields (source, vocabLength, generated,
 * ...) are kept for regeneration tracking; `ids` is the payload.
 *
 * Encoding note: Qwen4 GGUFs store tokens in GPT-2 byte-level-BPE unicode form
 * (tokenizer.ggml.model=gpt2). CJK lead bytes 0xE3-0xED are stored as-is, so
 * the generator's ban predicate works on stored-string chars U+00E3-U+00ED —
 * NOT on UTF-8 bytes of decoded tokens. IDs here are plain token ids and are
 * encoding-agnostic at injection time.
 */

export interface BanListMeta {
	source?: string;
	vocabLength?: number;
	count?: number;
	predicate?: string;
	encoding?: string;
	generated?: string;
}

export interface BanList {
	meta: BanListMeta;
	ids: number[];
}

export function parseBanList(json: string): BanList {
	const raw = JSON.parse(json) as Record<string, unknown>;
	if (!Array.isArray(raw?.ids) || raw.ids.length === 0) {
		throw new Error("ban list has no ids");
	}
	const ids: number[] = [];
	const seen = new Set<number>();
	for (const id of raw.ids as unknown[]) {
		if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
			throw new Error(`ban list contains invalid token id: ${String(id)}`);
		}
		if (seen.has(id)) {
			throw new Error(`ban list contains duplicate token id: ${id}`);
		}
		seen.add(id);
		ids.push(id);
	}
	// A declared count that disagrees with the payload means a truncated or
	// partially regenerated file; refuse to load a silently weaker ban.
	if (raw.count !== undefined) {
		if (typeof raw.count !== "number" || !Number.isInteger(raw.count) || raw.count < 1) {
			throw new Error(`ban list has invalid count: ${String(raw.count)}`);
		}
		if (raw.count !== ids.length) {
			throw new Error(
				`ban list count ${raw.count} does not match ${ids.length} ids; regenerate the ban list`,
			);
		}
	}
	if (
		raw.vocabLength !== undefined &&
		(typeof raw.vocabLength !== "number" ||
			!Number.isInteger(raw.vocabLength) ||
			raw.vocabLength < 1)
	) {
		throw new Error(`ban list has invalid vocabLength: ${String(raw.vocabLength)}`);
	}
	const meta: BanListMeta = {};
	if (typeof raw.source === "string") meta.source = raw.source;
	if (typeof raw.vocabLength === "number") meta.vocabLength = raw.vocabLength;
	if (typeof raw.count === "number") meta.count = raw.count;
	if (typeof raw.predicate === "string") meta.predicate = raw.predicate;
	if (typeof raw.encoding === "string") meta.encoding = raw.encoding;
	if (typeof raw.generated === "string") meta.generated = raw.generated;
	return { meta, ids };
}

/** Pair form [[id, bias], ...] — the beellama/llama.cpp fast path (plan step 2). */
export function buildPairs(ids: number[], value: number): [number, number][] {
	return ids.map((id) => [id, value]);
}

/** OpenAI dict form {id: bias} — standard, but slow on the beellama router. */
export function buildDict(ids: number[], value: number): Record<string, number> {
	const out: Record<string, number> = {};
	for (const id of ids) out[String(id)] = value;
	return out;
}
