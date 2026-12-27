import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Api, Model, Provider, RefreshModelsContext } from "@earendil-works/pi-ai";
import { isModelType } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/compat";

import { LlamaClient, normalizeLlamaServerUrl, parseLoginServerUrl } from "./client.ts";
import { refreshSelectable } from "./models.ts";

/**
 * pi-llama-think
 *
 * Registers a SEPARATE `llama-think` provider (it does NOT override the built-in
 * `llama.cpp` — pi loads built-in extensions after user extensions and the `llama.cpp`
 * built-in is not replaceable, so an extension can never win that id). Models from the
 * same llama.cpp router appear under `llama-think/<id>` alongside the built-in's
 * `llama.cpp/<id>`; select the `llama-think` ones for real thinking levels.
 *
 * For each loaded model it discovers the accepted reasoning efforts — preferring
 * llama.cpp's `chat_template_caps.reasoning_effort_levels` when present, else parsing the
 * chat template's `raise_exception` guard (parse.ts) — and sets `thinkingLevelMap` to
 * those efforts, using `thinkingFormat: "chat-template"` to emit a per-level
 * `reasoning_effort` in `chat_template_kwargs` (the built-in only sends a boolean
 * `enable_thinking`, i.e. off+medium).
 *
 * Templates with an `enable_thinking` switch keep the verified Qwen behavior:
 * `reasoning_effort` uses `omitWhenOff` so `off` never sends a rejected value, and
 * `enable_thinking: false` disables thinking. Always-thinking templates (e.g.
 * Muse Glimmer: no `enable_thinking`, omitting the effort defaults to `xhigh`) have
 * no off switch, so `off` maps to the weakest accepted effort instead and the effort kwarg
 * is always sent.
 *
 * Auth: run `/login llama-think` once (enter the server URL) — this provider cannot read
 * the built-in `llama.cpp` credential. Classifier models are intentionally not provided
 * (their APIs live only under a wildcard subpath that doesn't resolve for installed
 * extensions). See docs/pi-llama-think-implementation.md.
 *
 * Client and model mapping live in client.ts / models.ts (unit-tested); this file is
 * only pi wiring: auth, credential resolution, and the refresh/publish lifecycle.
 */

const LLAMA_PROVIDER_ID = "llama-think";
const DEFAULT_LLAMA_SERVER_URL = "http://127.0.0.1:9931";

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

type AuthCtx = { env: (name: string) => Promise<string | undefined> };
type CredentialLike = {
	type?: string;
	key?: string;
	env?: Record<string, string>;
};

function credentialServerUrl(credential: CredentialLike | undefined): string | undefined {
	const value = credential?.env?.LLAMA_BASE_URL;
	return typeof value === "string" && value.trim() ? normalizeLlamaServerUrl(value) : undefined;
}

async function resolveServerUrl(
	ctx: AuthCtx,
	credential: CredentialLike | undefined,
): Promise<string | undefined> {
	const configured = credentialServerUrl(credential) ?? (await ctx.env("LLAMA_BASE_URL"))?.trim();
	return configured ? normalizeLlamaServerUrl(configured) : undefined;
}

function createLlamaThinkProvider(): Provider {
	let models: Model<Api>[] = [];

	const provider: Provider = {
		id: LLAMA_PROVIDER_ID,
		name: "llama-think",
		baseUrl: `${normalizeLlamaServerUrl(DEFAULT_LLAMA_SERVER_URL)}/v1`,
		auth: {
			apiKey: {
				name: "llama-think server",
				login: async (interaction) => {
					let serverUrl: string | undefined;
					let first = true;
					while (serverUrl === undefined) {
						const enteredUrl = await interaction.prompt({
							type: "text",
							message: first
								? "llama-think server URL"
								: "llama-think server URL (invalid — enter an http/https URL)",
							placeholder: process.env.LLAMA_BASE_URL ?? DEFAULT_LLAMA_SERVER_URL,
						});
						first = false;
						serverUrl = parseLoginServerUrl(
							enteredUrl,
							process.env.LLAMA_BASE_URL,
							DEFAULT_LLAMA_SERVER_URL,
						);
					}
					const apiKey = (
						await interaction.prompt({ type: "secret", message: "API key (optional)" })
					).trim();
					await new LlamaClient(serverUrl, apiKey || undefined).list({
						signal: interaction.signal,
					});
					return {
						type: "api_key",
						key: apiKey || undefined,
						env: { LLAMA_BASE_URL: serverUrl },
					};
				},
				check: async ({ ctx, credential }) => {
					const serverUrl = await resolveServerUrl(ctx, credential);
					return serverUrl
						? {
								type: "api_key",
								source: credential ? "stored credential" : "LLAMA_BASE_URL",
							}
						: undefined;
				},
				resolve: async ({ ctx, credential }) => {
					const serverUrl = await resolveServerUrl(ctx, credential);
					if (!serverUrl) return undefined;
					const apiKey = credential?.key ?? (await ctx.env("LLAMA_API_KEY")) ?? "local";
					return {
						auth: { apiKey, baseUrl: `${serverUrl}/v1` },
						env: { ...credential?.env, LLAMA_BASE_URL: serverUrl },
						source: credential ? "stored credential" : "LLAMA_BASE_URL",
					};
				},
			},
		},
		getModels: () => models,
		refreshModels: async (context: RefreshModelsContext) => {
			const cachedContextWindows = new Map<string, number>();
			if (context.stored) {
				const restored = (context.stored.models ?? []).filter(
					(m) =>
						(m as { provider?: string }).provider === LLAMA_PROVIDER_ID &&
						isModelType(m, "chat") &&
						(m as { api?: string }).api === "openai-completions",
				);
				for (const m of restored) {
					cachedContextWindows.set(
						(m as { id: string }).id,
						(m as { contextWindow: number }).contextWindow,
					);
				}
				if (
					!(await context.publish({
						update: () => {
							models = restored as Model<Api>[];
						},
					}))
				) {
					return;
				}
			}

			if (
				!context.allowNetwork ||
				context.signal.aborted ||
				context.credential?.type !== "api_key"
			) {
				return;
			}
			const serverUrl = credentialServerUrl(context.credential as CredentialLike);
			if (!serverUrl) return;

			const client = new LlamaClient(serverUrl, (context.credential as CredentialLike)?.key);
			const refreshed = await refreshSelectable(
				client,
				serverUrl,
				LLAMA_PROVIDER_ID,
				cachedContextWindows,
				context.signal,
			);
			if (context.signal.aborted) return;

			await context.publish({
				persist: { models: refreshed, checkedAt: Date.now() },
				update: () => {
					models = refreshed;
				},
			});
		},
		// pi-ai's compat `stream` is typed against `ProviderStreamOptions`; the `Provider`
		// interface declares `ApiStreamOptions<T>`. The built-in passes it through untyped;
		// we cast at the boundary. `streamSimple` conforms as-is.
		stream: stream as Provider["stream"],
		streamSimple,
	};

	return provider;
}

export default function (pi: ExtensionAPI) {
	pi.registerProvider(createLlamaThinkProvider());
}
