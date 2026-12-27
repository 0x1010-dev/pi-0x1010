import { test } from "node:test";
import * as assert from "node:assert/strict";

import type { OpenAICompletionsCompat } from "@earendil-works/pi-ai";
import type { LlamaCatalogModel, LlamaClientLike, LlamaProps } from "./client.ts";

const compatOf = (m: { compat?: unknown }): OpenAICompletionsCompat =>
	m.compat as OpenAICompletionsCompat;
import {
	contextWindowOf,
	isChatModel,
	modelIsSelectable,
	refreshSelectable,
	runWithConcurrency,
	toPiModel,
} from "./models.ts";

function catalogModel(overrides: Partial<LlamaCatalogModel> = {}): LlamaCatalogModel {
	return {
		id: "m1",
		status: { value: "loaded" },
		...overrides,
	};
}

const QWEN_TEMPLATE =
	"{%- if resolved_reasoning_effort not in ('xhigh', 'medium', 'low') %}{{ raise_exception('x') }}{%- endif %}{%- if enable_thinking %}{%- endif %}";

test("contextWindowOf prefers runtime, then configured args, then cache, then train", () => {
	assert.equal(contextWindowOf(catalogModel({ meta: { n_ctx: 32000 } })), 32000);
	assert.equal(
		contextWindowOf(catalogModel({ status: { value: "loaded", args: ["-c", "64000"] } })),
		64000,
	);
	assert.equal(contextWindowOf(catalogModel(), 48000), 48000);
	assert.equal(contextWindowOf(catalogModel({ meta: { n_ctx_train: 131072 } })), 131072);
	assert.equal(contextWindowOf(catalogModel()), 128000);
});

test("modelIsSelectable: loaded/sleeping always, unloaded only via autoload preset", () => {
	assert.equal(modelIsSelectable(catalogModel({ status: { value: "sleeping" } }), false), true);
	assert.equal(
		modelIsSelectable(catalogModel({ status: { value: "unloaded" }, source: "preset" }), true),
		true,
	);
	assert.equal(
		modelIsSelectable(
			catalogModel({ status: { value: "unloaded", failed: true }, source: "preset" }),
			true,
		),
		false,
	);
	assert.equal(
		modelIsSelectable(catalogModel({ status: { value: "unloaded" }, source: "file" }), true),
		false,
	);
});

test("isChatModel excludes decision-only models", () => {
	assert.equal(
		isChatModel(catalogModel({ architecture: { output_modalities: ["decisions"] } })),
		false,
	);
	assert.equal(
		isChatModel(catalogModel({ architecture: { output_modalities: ["decisions", "text"] } })),
		true,
	);
	assert.equal(isChatModel(catalogModel()), true);
});

test("runWithConcurrency preserves order and caps in-flight calls", async () => {
	let inFlight = 0;
	let peak = 0;
	const out = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
		inFlight++;
		peak = Math.max(peak, inFlight);
		await new Promise((r) => setTimeout(r, 5));
		inFlight--;
		return n * 10;
	});
	assert.deepEqual(out, [10, 20, 30, 40, 50]);
	assert.ok(peak <= 2, `peak ${peak} exceeded cap`);
});

test("toPiModel: Qwen template → chat-template kwargs with omitWhenOff", () => {
	const model = toPiModel(catalogModel(), "http://host", { chat_template: QWEN_TEMPLATE }, "p");
	assert.equal(model.reasoning, true);
	assert.equal(model.thinkingLevelMap?.off, "off");
	assert.equal(model.thinkingLevelMap?.low, "low");
	assert.equal(model.thinkingLevelMap?.high, null);
	assert.deepEqual(compatOf(model), {
		supportsStore: false,
		supportsReasoningEffort: false,
		supportsUsageInStreaming: true,
		supportsStrictMode: false,
		maxTokensField: "max_tokens",
		thinkingFormat: "chat-template",
		chatTemplateKwargs: {
			enable_thinking: { $var: "thinking.enabled" },
			reasoning_effort: { $var: "thinking.effort", omitWhenOff: true },
			preserve_thinking: true,
		},
	});
});

test("toPiModel: caps levels win over template parse; always-thinking drops omitWhenOff", () => {
	const model = toPiModel(
		catalogModel(),
		"http://host",
		{
			chat_template: "plain template; reasoning via effort only",
			chat_template_caps: {
				supports_reasoning_effort: true,
				reasoning_effort_levels: ["low", "high"],
			},
		},
		"p",
	);
	assert.equal(model.thinkingLevelMap?.off, "low");
	const kwargs = compatOf(model).chatTemplateKwargs as Record<string, unknown>;
	assert.equal("enable_thinking" in kwargs, false);
	assert.deepEqual(kwargs.reasoning_effort, { $var: "thinking.effort" });
});

test("toPiModel: thinking template without parseable efforts falls back to qwen format", () => {
	const model = toPiModel(
		catalogModel(),
		"http://host",
		{ chat_template: "enable_thinking only" },
		"p",
	);
	assert.equal(model.reasoning, true);
	assert.equal(compatOf(model).thinkingFormat, "qwen-chat-template");
});

test("toPiModel: no props → no reasoning; image modality propagates", () => {
	const model = toPiModel(
		catalogModel({ architecture: { input_modalities: ["text", "image"] } }),
		"http://host",
		undefined,
		"p",
	);
	assert.equal(model.reasoning, false);
	assert.deepEqual(model.input, ["text", "image"]);
	assert.equal(model.maxTokens, model.contextWindow);
});

test("refreshSelectable isolates a failing /props to that one model", async () => {
	const client: LlamaClientLike = {
		list: async () => [
			catalogModel({ id: "good" }),
			catalogModel({ id: "bad" }),
			catalogModel({ id: "sleeping", status: { value: "sleeping" } }),
		],
		props: async ({ model } = {}) => {
			if (model === "bad") throw new Error("props exploded");
			return { chat_template: QWEN_TEMPLATE } as LlamaProps;
		},
	};
	const models = await refreshSelectable(
		client,
		"http://host",
		"p",
		new Map(),
		new AbortController().signal,
	);
	assert.equal(models.length, 3);
	const good = models.find((m) => m.id === "good")!;
	assert.equal(good.reasoning, true);
	const bad = models.find((m) => m.id === "bad")!;
	assert.equal(bad.reasoning, false); // degraded, not fatal
	// Sleeping models are not probed (would wake them).
	const sleeping = models.find((m) => m.id === "sleeping")!;
	assert.equal(sleeping.reasoning, false);
});
