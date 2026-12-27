/**
 * llama.cpp router client. Only the endpoints pi-llama-think needs:
 * `GET /models` (catalog) and `GET /props` (chat template + caps).
 *
 * Pure HTTP + shape validation; no pi imports, so tests inject a fake fetch.
 */

export interface LlamaCatalogModel {
	id: string;
	status: {
		value: string;
		failed?: boolean;
		args?: string[];
		exit_code?: number;
	};
	source?: string;
	architecture?: {
		input_modalities?: string[];
		output_modalities?: string[];
	};
	meta?: { n_ctx?: number; n_ctx_train?: number };
}

export interface LlamaChatTemplateCaps {
	supports_reasoning_effort?: boolean;
	supports_preserve_reasoning?: boolean;
	reasoning_effort_levels?: string[];
}

export interface LlamaProps {
	models_autoload?: boolean;
	chat_template?: string;
	chat_template_caps?: LlamaChatTemplateCaps;
}

/** Structural subset of LlamaClient used by model mapping / refresh. */
export interface LlamaClientLike {
	list(options?: { signal?: AbortSignal }): Promise<LlamaCatalogModel[]>;
	props(options?: { model?: string; signal?: AbortSignal }): Promise<LlamaProps>;
}

/** Canonical server root: no hash/query, no trailing slash, no `/v1` suffix. */
export function normalizeLlamaServerUrl(value: string): string {
	const url = new URL(value.trim());
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Server URL must use http or https");
	}
	url.hash = "";
	url.search = "";
	url.pathname = url.pathname.replace(/\/+$/u, "").replace(/\/v1$/u, "") || "/";
	return url.toString().replace(/\/$/u, "");
}

export function llamaInferenceUrl(serverUrl: string): string {
	return `${normalizeLlamaServerUrl(serverUrl)}/v1`;
}

/**
 * Resolve a URL typed at login: the entry, else the ambient env fallback,
 * else the default. Returns undefined when the chosen candidate is not a
 * valid http/https URL, so the caller can re-prompt instead of throwing.
 */
export function parseLoginServerUrl(
	input: string,
	envFallback: string | undefined,
	fallback: string,
): string | undefined {
	const candidate = input.trim() || envFallback || fallback;
	try {
		return normalizeLlamaServerUrl(candidate);
	} catch {
		return undefined;
	}
}

/** Keep only the caps fields we rely on; drop anything unexpected from the server. */
export function sanitizeCaps(raw: unknown): LlamaChatTemplateCaps {
	const caps = (
		typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}
	) as Record<string, unknown>;
	const out: LlamaChatTemplateCaps = {};
	if (typeof caps.supports_reasoning_effort === "boolean") {
		out.supports_reasoning_effort = caps.supports_reasoning_effort;
	}
	if (typeof caps.supports_preserve_reasoning === "boolean") {
		out.supports_preserve_reasoning = caps.supports_preserve_reasoning;
	}
	if (Array.isArray(caps.reasoning_effort_levels)) {
		const levels = caps.reasoning_effort_levels.filter(
			(v): v is string => typeof v === "string" && v.trim().length > 0,
		);
		if (levels.length > 0) out.reasoning_effort_levels = levels;
	}
	return out;
}

export class LlamaClient implements LlamaClientLike {
	serverUrl: string;
	apiKey?: string;
	private readonly fetchFn: typeof fetch;

	constructor(serverUrl: string, apiKey?: string, fetchFn: typeof fetch = globalThis.fetch) {
		this.serverUrl = normalizeLlamaServerUrl(serverUrl);
		this.apiKey = apiKey;
		this.fetchFn = fetchFn;
	}

	private async request(path: string, init: RequestInit = {}): Promise<unknown> {
		const headers = new Headers(init.headers);
		if (init.body !== undefined) headers.set("Content-Type", "application/json");
		if (this.apiKey) headers.set("Authorization", `Bearer ${this.apiKey}`);
		const timeout = AbortSignal.timeout(15_000);
		const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
		const response = await this.fetchFn(`${this.serverUrl}${path}`, {
			...init,
			headers,
			signal,
		});
		let payload: unknown;
		try {
			payload = await response.json();
		} catch {
			payload = undefined;
		}
		if (!response.ok) {
			const message =
				payload && typeof payload === "object" && "error" in payload
					? (payload as { error?: { message?: string } }).error?.message
					: `llama.cpp returned HTTP ${response.status}`;
			throw new Error(message ?? `llama.cpp returned HTTP ${response.status}`);
		}
		return payload;
	}

	async list(options: { signal?: AbortSignal } = {}): Promise<LlamaCatalogModel[]> {
		const payload = (await this.request(`/models`, { signal: options.signal })) as
			{ data?: LlamaCatalogModel[] } | undefined;
		// A 200 with a non-JSON body (proxy error page) yields undefined here —
		// same clean error as a malformed catalog, not a TypeError.
		if (!payload || !Array.isArray(payload.data)) {
			throw new Error("llama.cpp returned an invalid model catalog");
		}
		return payload.data;
	}

	async props(options: { model?: string; signal?: AbortSignal } = {}): Promise<LlamaProps> {
		const query = options.model
			? `?${new URLSearchParams({ model: options.model, autoload: "false" })}`
			: "";
		const payload = (await this.request(`/props${query}`, { signal: options.signal })) as
			LlamaProps | undefined;
		if (typeof payload !== "object" || payload === null) return {};
		return {
			...(typeof payload.models_autoload === "boolean"
				? { models_autoload: payload.models_autoload }
				: {}),
			...(typeof payload.chat_template === "string"
				? { chat_template: payload.chat_template }
				: {}),
			...(payload.chat_template_caps &&
			typeof payload.chat_template_caps === "object" &&
			!Array.isArray(payload.chat_template_caps)
				? {
						chat_template_caps: sanitizeCaps(payload.chat_template_caps),
					}
				: {}),
		};
	}
}
