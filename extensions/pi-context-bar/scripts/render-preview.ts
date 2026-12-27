/**
 * Render pi-context-bar preview frames as JSON cells for draw-preview.py.
 *
 * Uses the REAL bar renderer (buildBottomBar) with a cell-capturing theme,
 * so the preview cannot drift from what ships. Run from the repo root:
 *
 *   npx tsx extensions/pi-context-bar/scripts/render-preview.ts \
 *     | python3 extensions/pi-context-bar/scripts/draw-preview.py \
 *       extensions/pi-context-bar/preview.png
 */
import { buildBottomBar, type BarState, type BarTheme } from "../src/status-bar.ts";

interface Cell {
	t: string;
	c: string;
	b?: boolean;
	d?: boolean;
}

/** Theme stand-in that records styled cells instead of ANSI. */
function cellTheme(): BarTheme & { cells: Cell[] } {
	const cells: Cell[] = [];
	const push = (t: string, c: string, b?: boolean, d?: boolean) => {
		if (!t) return;
		const last = cells[cells.length - 1];
		if (last && last.c === c && !!last.b === !!b && !!last.d === !!d) last.t += t;
		else cells.push({ t, c, b, d });
	};
	const theme = {
		fg: (c: string, t: string) => {
			push(t, c);
			return t;
		},
		style: (t: string, o?: { fg?: string; bold?: boolean; dim?: boolean }) => {
			push(t, o?.fg ?? "text", o?.bold, o?.dim);
			return t;
		},
	};
	// Only fg/style are used by the renderer.
	return Object.assign(theme, { cells }) as unknown as BarTheme & { cells: Cell[] };
}

const W = 86; // interior width (pi draws side borders around it)

function frame(
	s: BarState,
	prompt: string,
	left: string,
	right: string,
	width: number = W,
): Cell[][] {
	const th = cellTheme();
	// In a live session the idle line takes the editor's live border color —
	// here the thinking-`high` violet, matching the top separator.
	const border = (t: string) => th.fg("thinkingHigh", t);
	const bar = buildBottomBar(width, th, border, s);

	const rows: Cell[][] = [];
	rows.push([{ t: `┌${"─".repeat(width)}┐`, c: "thinkingHigh" }]);
	rows.push([
		{ t: "│", c: "thinkingHigh" },
		{ t: ` ${prompt}`.padEnd(width), c: "text" },
		{ t: "│", c: "thinkingHigh" },
	]);
	rows.push([
		{ t: "├", c: "thinkingHigh" },
		...(bar !== null ? th.cells : [{ t: "─".repeat(width), c: "thinkingHigh" }]),
		{ t: "┤", c: "thinkingHigh" },
	]);
	// Footer mirrors shipping color segments: cwd dim, branch accent,
	// dirty warning, ahead success, behind warning; right stays dim.
	const branchMatch = /^(.+?) \((\S+) \*(\d+) ↑(\d+)↓(\d+)\)$/.exec(left);
	const leftCells: Cell[] = branchMatch
		? [
				{ t: `  ${branchMatch[1]} (`, c: "dim" },
				{ t: branchMatch[2], c: "accent" },
				{ t: ` *${branchMatch[3]}`, c: "warning" },
				{ t: ` ↑${branchMatch[4]}`, c: "success" },
				{ t: `↓${branchMatch[5]}`, c: "warning" },
				{ t: ")", c: "dim" },
			]
		: [{ t: `  ${left}`, c: "dim" }];
	const leftW = leftCells.reduce((a, c) => a + c.t.length, 0);
	const gap = " ".repeat(Math.max(1, width - leftW - right.length));
	rows.push([...leftCells, { t: gap, c: "dim" }, { t: right, c: "dim" }]);
	return rows;
}

const left = "~/Code/Personal/pi-0x1010 (main *3 ↑1↓2)";
const right = "gpt-5.1 · high";
const prompt = "type your prompt…";
const thr = 0.9; // 200k window − 20k reserve

const frames: { s: BarState; width?: number; left?: string; right?: string }[] = [
	{
		s: {
			usedTokens: 60000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: null,
			inFlightTokens: 0,
			burnPerTurn: null,
			compact: null,
		},
	},
	{
		s: {
			usedTokens: 78000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: 60000,
			inFlightTokens: 4000,
			burnPerTurn: 12000,
			compact: null,
		},
	},
	{
		s: {
			usedTokens: 172000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: null,
			inFlightTokens: 0,
			burnPerTurn: 12000,
			compact: null,
		},
	},
	{
		s: {
			usedTokens: 181000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: null,
			inFlightTokens: 0,
			burnPerTurn: 12000,
			compact: { kind: "compacting" },
		},
	},
	{
		s: {
			usedTokens: 181000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: null,
			inFlightTokens: 0,
			burnPerTurn: 12000,
			compact: { kind: "failed", reason: "overflow" },
		},
	},
	{
		// Narrow terminal: stats slot is long, bar shrinks around it.
		width: 40,
		left: "~/Code/pi-0x1010",
		right: "gpt-5.1",
		s: {
			usedTokens: 172000,
			contextWindow: 200000,
			thresholdFraction: thr,
			baseTokens: null,
			inFlightTokens: 0,
			burnPerTurn: 12000,
			compact: null,
		},
	},
];

console.log(
	JSON.stringify({
		frames: frames.map((f) => frame(f.s, prompt, f.left ?? left, f.right ?? right, f.width)),
	}),
);
