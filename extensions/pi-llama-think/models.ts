/**
 * Mapping from llama.cpp catalog entries to pi models, plus the refresh
 * orchestration. Mirrors the built-in `llama.cpp` provider except for the
 * thinking wiring (per-level `reasoning_effort` via `chat-template`), and
 * with refresh failures isolated per model.
 *
 * No pi imports beyond types, so tests drive it with a fake client.
 */

import type { Api, Model } from "@earendil-works/pi-ai";

import {
	type LlamaCatalogModel,
	type LlamaClientLike,
	type LlamaProps,
	llamaInferenceUrl,
} from "./client.ts";
import { buildLevelMap, parseEfforts } from "./parse.ts";

/** Max parallel `/props` calls during a refresh. */
export const PROPS_CONCURRENCY = 4;

/** Map items through `fn` with at most `limit` calls in flight, preserving order. */
export async function runWithConcurrency<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index]);
		}
	});
	await Promise.all(workers);
	return results;
}

export function modelIsSelectable(model: LlamaCatalogModel, routerAutoload: boolean): boolean {
	if (model.status.value === "loaded") return true;
	// llama.cpp reports idle-slept models as "sleeping"; requests wake them automatically.
	if (model.status.value === "sleeping") return true;
	// Unloaded presets are routable only when router autoload can load them on first use.
	return (
		routerAutoload &&
		model.status.value === "unloaded" &&
		!model.status.failed &&
		model.source === "preset"
	);
}

async function routerAutoloadEnabled(
	client: LlamaClientLike,
	catalog: LlamaCatalogModel[],
	signal: AbortSignal,
): Promise<boolean> {
	if (!catalog.some((m) => m.status.value === "unloaded" && m.source === "preset")) return false;
	try {
		return (await client.props({ signal })).models_autoload === true;
	} catch {
		return false;
	}
}

/** Decision-only models cannot generate text and are not listed for chat. */
export function isChatModel(model: LlamaCatalogModel): boolean {
	const output = model.architecture?.output_modalities;
	return output?.includes("decisions") !== true || output?.includes("text") === true;
}

function configuredContextWindow(model: LlamaCatalogModel): number | undefined {
	const args = model.status.args ?? [];
	for (let i = 0; i < args.length - 1; i++) {
		const flag = args[i];
		if (flag !== "--ctx-size" && flag !== "-c" && flag !== "-ctx") continue;
		const contextWindow = Number(args[i + 1]);
		if (Number.isSafeInteger(contextWindow) && contextWindow > 0) return contextWindow;
	}
	return undefined;
}

export function contextWindowOf(model: LlamaCatalogModel, cached?: number): number {
	const runtime = model.meta?.n_ctx;
	if (runtime && runtime > 0) return runtime;
	const configured = configuredContextWindow(model);
	if (configured) return configured;
	if (cached && cached > 0) return cached;
	const train = model.meta?.n_ctx_train;
	return train && train > 0 ? train : 128000;
}

/**
 * Build a chat-model entry. `maxTokens` is a ceiling only: pi clamps each
 * request's maxTokens to this value, and the built-in sets it to the full
 * context window, so we match it (no extra clamp beyond the request default).
 */
export function toPiModel(
	model: LlamaCatalogModel,
	serverUrl: string,
	props: LlamaProps | undefined,
	providerId: string,
	cachedContextWindow?: number,
): Model<Api> {
	const contextWindow = contextWindowOf(model, cachedContextWindow);
	const template = props?.chat_template;
	const caps = props?.chat_template_caps;
	// A template may expose reasoning without `enable_thinking` (always-thinking templates
	// such as Muse Glimmer only accept `reasoning_effort`); caps, when present, are the
	// authoritative source for the accepted levels.
	const hasEnableThinking = template?.includes("enable_thinking") === true;
	const parsedEfforts = template ? parseEfforts(template) : [];
	const efforts =
		caps?.reasoning_effort_levels && caps.reasoning_effort_levels.length > 0
			? caps.reasoning_effort_levels
			: parsedEfforts;
	const hasThinking =
		hasEnableThinking || caps?.supports_reasoning_effort === true || parsedEfforts.length > 0;
	const supportsEffort = hasThinking && efforts.length > 0;
	// No `enable_thinking` switch: omitting the effort falls back to the template default
	// (xhigh for Glimmer), so `off` must send the weakest effort explicitly.
	const alwaysThinking = supportsEffort && !hasEnableThinking;

	return {
		id: model.id,
		name: model.id,
		api: "openai-completions",
		provider: providerId,
		baseUrl: llamaInferenceUrl(serverUrl),
		reasoning: hasThinking,
		...(hasThinking && { thinkingLevelMap: buildLevelMap(efforts, { alwaysThinking }) }),
		input: model.architecture?.input_modalities?.includes("image")
			? (["text", "image"] as ("text" | "image")[])
			: (["text"] as ("text" | "image")[]),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow,
		maxTokens: contextWindow,
		compat: {
			supportsStore: false,
			supportsReasoningEffort: false,
			supportsUsageInStreaming: true,
			supportsStrictMode: false,
			maxTokensField: "max_tokens",
			...(hasThinking &&
				supportsEffort && {
					thinkingFormat: "chat-template",
					chatTemplateKwargs: {
						// Only templates that read it get the switch; always-thinking templates
						// ignore it, and their `off` is handled by the weakest-effort mapping.
						...(hasEnableThinking && {
							enable_thinking: { $var: "thinking.enabled" },
						}),
						reasoning_effort: {
							$var: "thinking.effort",
							...(hasEnableThinking && { omitWhenOff: true }),
						},
						preserve_thinking: true,
					},
				}),
			// Thinking template with no parseable effort guard: fall back to the built-in
			// boolean behavior so the model at least gets thinking on/off.
			...(hasThinking && !supportsEffort && { thinkingFormat: "qwen-chat-template" }),
		},
	};
}

/**
 * Fetch the catalog and map every selectable chat model. Only loaded models
 * expose their chat template without side effects; unloaded autoload presets
 * and sleeping models stay without thinking support until loaded + refresh.
 * A failing `/props` for one model degrades just that model (no thinking
 * info), never the whole refresh.
 */
export async function refreshSelectable(
	client: LlamaClientLike,
	serverUrl: string,
	providerId: string,
	cachedContextWindows: ReadonlyMap<string, number>,
	signal: AbortSignal,
): Promise<Model<Api>[]> {
	const catalog = await client.list({ signal });
	if (signal.aborted) return [];
	const routerAutoload = await routerAutoloadEnabled(client, catalog, signal);
	if (signal.aborted) return [];
	const selectable = catalog.filter(
		(m) => modelIsSelectable(m, routerAutoload) && isChatModel(m),
	);
	return runWithConcurrency(selectable, PROPS_CONCURRENCY, async (m) => {
		let props: LlamaProps | undefined;
		if (m.status.value === "loaded") {
			try {
				props = await client.props({ model: m.id, signal });
			} catch {
				props = undefined;
			}
		}
		return toPiModel(m, serverUrl, props, providerId, cachedContextWindows.get(m.id));
	});
}
