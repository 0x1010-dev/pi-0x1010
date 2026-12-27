import { test } from "node:test";
import * as assert from "node:assert/strict";

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";

import { createFooter } from "../src/footer.ts";

// Style-stripping theme: spans reduce to plain text, width checks stay honest.
const theme = { fg: (_color: string, text: string) => text } as unknown as Theme;
const tui = { requestRender: () => {} } as unknown as TUI;

function renderFooter(
	width: number,
	overrides: {
		cwd?: string;
		branch?: string | null;
		git?: Parameters<typeof createFooter>[2];
	} = {},
) {
	const ctx = {
		cwd: overrides.cwd ?? "/home/luis/Code/Personal/pi-0x1010",
		model: { id: "gpt-5.1" },
	} as unknown as ExtensionContext;
	const footerData = {
		getGitBranch: () => overrides.branch ?? "main",
		getExtensionStatuses: () => new Map(),
		onBranchChange: () => () => {},
	};
	const factory = createFooter(
		ctx,
		() => "high",
		() => overrides.git?.() ?? { dirty: 3, ahead: 1, behind: 2 },
	);
	const component = factory(tui, theme, footerData as never);
	return component.render(width)[0];
}

test("footer render: cwd + branch state left, model · effort right, fills width", () => {
	const line = renderFooter(80);
	assert.equal(visibleWidth(line), 80);
	assert.ok(line.startsWith("~/Code/Personal/pi-0x1010 (main *3 ↑1↓2)"), line);
	assert.ok(line.endsWith("gpt-5.1 · high"), line);
});

test("footer render: branch segments are color-coded, cwd and right stay dim", () => {
	const spans: { color: string; text: string }[] = [];
	const recordingTheme = {
		fg: (color: string, text: string) => {
			spans.push({ color, text });
			return text;
		},
	} as unknown as Theme;
	const ctx = {
		cwd: "/home/luis/Code/Personal/pi-0x1010",
		model: { id: "gpt-5.1" },
	} as unknown as ExtensionContext;
	const factory = createFooter(
		ctx,
		() => "high",
		() => ({ dirty: 3, ahead: 1, behind: 2 }),
	);
	const component = factory(tui, recordingTheme, {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map(),
		onBranchChange: () => () => {},
	} as never);
	component.render(80);
	assert.ok(
		spans.some((s) => s.color === "accent" && s.text === "main"),
		"branch accent",
	);
	assert.ok(
		spans.some((s) => s.color === "warning" && s.text === " *3"),
		"dirty warning",
	);
	assert.ok(
		spans.some((s) => s.color === "success" && s.text === " ↑1"),
		"ahead success",
	);
	assert.ok(
		spans.some((s) => s.color === "warning" && s.text === "↓2"),
		"behind warning",
	);
	assert.ok(
		spans.some((s) => s.color === "dim" && s.text === "~/Code/Personal/pi-0x1010"),
		"cwd stays dim",
	);
});

test("footer render: narrow width truncates the path, keeps the right label intact", () => {
	const line = renderFooter(30);
	assert.equal(visibleWidth(line), 30, `width: ${JSON.stringify(line)}`);
	assert.ok(line.endsWith("gpt-5.1 · high"), `right intact: ${JSON.stringify(line)}`);
	assert.ok(line.includes("…"), "path truncated with ellipsis");
});

test("footer render: no branch, no effort -> bare cwd left, model right", () => {
	const ctx = {
		cwd: "/tmp/x",
		model: { id: "gpt-5.1" },
	} as unknown as ExtensionContext;
	const factory = createFooter(
		ctx,
		() => null,
		() => null,
	);
	const component = factory(tui, theme, {
		getGitBranch: () => null,
		getExtensionStatuses: () => new Map(),
		onBranchChange: () => () => {},
	} as never);
	const line = component.render(40)[0];
	assert.equal(visibleWidth(line), 40);
	assert.ok(line.startsWith("/tmp/x"), line);
	assert.ok(line.endsWith("gpt-5.1"), line);
});
