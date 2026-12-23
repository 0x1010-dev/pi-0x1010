/**
 * Request-payload gating and logit_bias injection.
 *
 * Pure functions — pi wiring lives in index.ts. The `before_provider_request`
 * hook fires after pi builds the full provider payload and before the HTTP
 * send; returning a value replaces the payload. The event carries no model
 * field, so gating is on `payload.model` (OpenAI chat-completions shape; the
 * llama-think provider uses the openai-completions API).
 *
 * Format matters: the pair form [[id, bias], ...] takes beellama's fast parse
 * path (~0.25s TTFT); the OpenAI dict form hits a per-entry slow path
 * (~6-8s TTFT). Verified in plan step 2. Default: pairs.
 */

export type BiasFormat = "pairs" | "dict";

export type LogitBias = [number, number][] | Record<string, number>;

export interface GuardOptions {
	/** Target model ids (exact match against payload.model). */
	models: Set<string>;
	/** Prebuilt bias in the target format. */
	bias: LogitBias;
	format: BiasFormat;
}

/** Normalize any accepted logit_bias shape to pairs. undefined when absent/unusable. */
export function toPairs(bias: unknown): [number, number][] | undefined {
	if (bias == null) return undefined;
	if (Array.isArray(bias)) {
		const out: [number, number][] = [];
		for (const entry of bias) {
			if (
				Array.isArray(entry) &&
				entry.length >= 2 &&
				typeof entry[0] === "number" &&
				typeof entry[1] === "number" &&
				Number.isFinite(entry[0]) &&
				Number.isFinite(entry[1])
			) {
				out.push([entry[0], entry[1]]);
			}
		}
		return out;
	}
	if (typeof bias === "object") {
		const out: [number, number][] = [];
		for (const [key, value] of Object.entries(bias as Record<string, unknown>)) {
			const id = Number(key);
			if (
				Number.isInteger(id) &&
				id >= 0 &&
				typeof value === "number" &&
				Number.isFinite(value)
			) {
				out.push([id, value]);
			}
		}
		return out;
	}
	return undefined;
}

function fromPairs(pairs: [number, number][], format: BiasFormat): LogitBias {
	if (format === "pairs") return pairs;
	const out: Record<string, number> = {};
	for (const [id, value] of pairs) out[String(id)] = value;
	return out;
}

/**
 * Returns the replacement payload, or undefined to leave the request untouched.
 * Never mutates the input payload. Merging is by token id (later wins), which
 * makes a hook re-fire on an already-injected payload idempotent.
 */
export function applyGuard(payload: unknown, options: GuardOptions): unknown {
	if (typeof payload !== "object" || payload === null) return undefined;
	const obj = payload as Record<string, unknown>;
	if (typeof obj.model !== "string" || !options.models.has(obj.model)) return undefined;

	const ours = toPairs(options.bias);
	if (!ours || ours.length === 0) return undefined;
	const existing = toPairs(obj.logit_bias);
	let merged: [number, number][];
	if (existing && existing.length > 0) {
		const byId = new Map<number, number>();
		for (const [id, value] of existing) byId.set(id, value);
		for (const [id, value] of ours) byId.set(id, value);
		merged = [...byId.entries()];
	} else {
		merged = ours;
	}
	return { ...obj, logit_bias: fromPairs(merged, options.format) };
}
