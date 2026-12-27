import { test } from "node:test";
import * as assert from "node:assert/strict";

import {
	LlamaClient,
	llamaInferenceUrl,
	normalizeLlamaServerUrl,
	parseLoginServerUrl,
	sanitizeCaps,
} from "./client.ts";

test("normalizeLlamaServerUrl strips /v1, query, hash and trailing slashes", () => {
	assert.equal(normalizeLlamaServerUrl("http://host:9931/v1/"), "http://host:9931");
	assert.equal(normalizeLlamaServerUrl("https://host/base/v1?x=1#frag"), "https://host/base");
	assert.equal(normalizeLlamaServerUrl("http://host/"), "http://host");
	assert.equal(llamaInferenceUrl("http://host/v1"), "http://host/v1");
});

test("normalizeLlamaServerUrl rejects non-http protocols", () => {
	assert.throws(() => normalizeLlamaServerUrl("ftp://host"), /http or https/);
});

test("sanitizeCaps keeps only typed fields and non-empty string levels", () => {
	assert.deepEqual(
		sanitizeCaps({
			supports_reasoning_effort: true,
			supports_preserve_reasoning: "yes",
			reasoning_effort_levels: ["low", "", "  ", 3, "high"],
			unrelated: true,
		}),
		{ supports_reasoning_effort: true, reasoning_effort_levels: ["low", "high"] },
	);
	assert.deepEqual(sanitizeCaps(null), {});
	assert.deepEqual(sanitizeCaps(["low"]), {});
});

function fakeFetch(handler: (url: string) => unknown, status = 200) {
	return (async (url: string) => ({
		ok: status >= 200 && status < 300,
		status,
		json: async () => handler(url),
	})) as typeof fetch;
}

test("LlamaClient.list parses catalog and sends auth header", async () => {
	let auth: string | undefined;
	const client = new LlamaClient("http://host/v1", "secret", (async (_url, init) => {
		auth = new Headers(init?.headers).get("authorization") ?? undefined;
		return {
			ok: true,
			status: 200,
			json: async () => ({ data: [{ id: "m1", status: { value: "loaded" } }] }),
		};
	}) as typeof fetch);
	const catalog = await client.list();
	assert.equal(catalog[0].id, "m1");
	assert.equal(auth, "Bearer secret");
	assert.equal(client.serverUrl, "http://host");
});

test("LlamaClient.list rejects malformed catalog", async () => {
	const client = new LlamaClient(
		"http://host",
		undefined,
		fakeFetch(() => ({ nope: true })),
	);
	await assert.rejects(() => client.list(), /invalid model catalog/);
});

test("LlamaClient.list rejects non-object payloads (non-JSON 200 body)", async () => {
	for (const body of ["nope", undefined, null, []] as const) {
		const client = new LlamaClient(
			"http://host",
			undefined,
			fakeFetch(() => body),
		);
		await assert.rejects(() => client.list(), /invalid model catalog/);
	}
});

test("parseLoginServerUrl: entry wins, env fallback, default; invalid -> undefined", () => {
	assert.equal(parseLoginServerUrl("http://x/v1", "http://env", "http://def"), "http://x");
	assert.equal(parseLoginServerUrl("  ", "http://env", "http://def"), "http://env");
	assert.equal(parseLoginServerUrl("", undefined, "http://def"), "http://def");
	assert.equal(parseLoginServerUrl("not a url", undefined, "http://def"), undefined);
	assert.equal(parseLoginServerUrl("ftp://host", undefined, "http://def"), undefined);
});

test("LlamaClient.request surfaces server error message", async () => {
	const client = new LlamaClient(
		"http://host",
		undefined,
		fakeFetch(() => ({ error: { message: "boom" } }), 500),
	);
	await assert.rejects(() => client.list(), /boom/);
});

test("LlamaClient.props requests autoload=false and sanitizes caps", async () => {
	let url = "";
	const client = new LlamaClient("http://host", undefined, (async (u: string) => {
		url = u;
		return {
			ok: true,
			status: 200,
			json: async () => ({
				models_autoload: true,
				chat_template: "tpl",
				chat_template_caps: { supports_reasoning_effort: true, junk: 1 },
			}),
		};
	}) as typeof fetch);
	const props = await client.props({ model: "m1" });
	assert.match(url, /\/props\?model=m1&autoload=false/);
	assert.deepEqual(props, {
		models_autoload: true,
		chat_template: "tpl",
		chat_template_caps: { supports_reasoning_effort: true },
	});
});

test("LlamaClient.props returns {} for non-object payload", async () => {
	const client = new LlamaClient(
		"http://host",
		undefined,
		fakeFetch(() => "nope"),
	);
	assert.deepEqual(await client.props(), {});
});
