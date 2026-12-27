import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";

import { buildBottomBar, type BarState, type BarTheme } from "./status-bar.ts";
import type { BarStateStore } from "./state.ts";

interface BarContext {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	store: BarStateStore;
	/** Called once with the TUI instance when the editor is constructed. */
	onTui?: (tui: TUI) => void;
}

/** pi's built-in default (SETTINGS_DEFAULTS.compaction.reserveTokens). */
export const DEFAULT_RESERVE_TOKENS = 16384;

interface ThresholdModel {
	provider: string;
	id: string;
	contextWindow: number;
}

interface ThresholdSettings {
	compaction?: {
		enabled?: boolean;
		reserveTokens?: number;
		modelOverrides?: Record<string, { reserveTokens?: number }>;
	};
}

/**
 * Fraction of the window at which auto-compaction triggers
 * (`1 - reserveTokens / window`), or null when there is no such threshold:
 * no model, no window, compaction disabled, or a reserve that leaves no
 * positive headroom. Mirrors pi's `shouldCompact` resolution order:
 * per-model override -> global reserve -> built-in default.
 */
export function resolveThresholdFraction(
	settings: ThresholdSettings | null | undefined,
	model: ThresholdModel | null | undefined,
): number | null {
	if (!model || model.contextWindow <= 0) return null;
	const compaction = settings?.compaction;
	if (compaction?.enabled === false) return null;
	const key = `${model.provider}/${model.id}`;
	const reserve =
		compaction?.modelOverrides?.[key]?.reserveTokens ??
		compaction?.reserveTokens ??
		DEFAULT_RESERVE_TOKENS;
	if (!Number.isFinite(reserve) || reserve < 0) return null;
	const frac = 1 - reserve / model.contextWindow;
	return frac > 0 ? Math.min(1, frac) : null;
}

function currentThresholdFraction(pi: ExtensionAPI, ctx: ExtensionContext): number | null {
	try {
		return resolveThresholdFraction(pi.getSettings(), ctx.model);
	} catch {
		return null;
	}
}

function readState(pi: ExtensionAPI, ctx: ExtensionContext, store: BarStateStore): BarState {
	const usage = ctx.getContextUsage();
	return {
		usedTokens: usage?.tokens ?? null,
		contextWindow: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
		thresholdFraction: currentThresholdFraction(pi, ctx),
		baseTokens: store.turnBaseline(),
		inFlightTokens: store.inFlightTokens(),
		burnPerTurn: store.burnPerTurn(),
		compact: store.flashAt(),
	};
}

/** Editor whose bottom border is the context progress bar. */
export class ProgressEditor extends CustomEditor {
	private getBarState: () => BarState;
	private getBarTheme: () => BarTheme;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		options: { paddingX?: number },
		getBarState: () => BarState,
		getBarTheme: () => BarTheme,
	) {
		super(tui, theme, keybindings, options);
		this.getBarState = getBarState;
		this.getBarTheme = getBarTheme;
	}

	override renderBottomBorder(width: number, hiddenLineCount: number): string {
		if (hiddenLineCount > 0) {
			// Scroll status: exactly Pi's original — solid border with a
			// centered " ↓ N more " in the border color.
			return super.renderBottomBorder(width, hiddenLineCount);
		}
		const line = buildBottomBar(
			width,
			this.getBarTheme(),
			// Live editor border color (thinking-level / bash-mode aware) —
			// the same function pi paints the top separator with.
			this.borderColor ?? ((t: string) => t),
			this.getBarState(),
		);
		if (line !== null) return line;
		return super.renderBottomBorder(width, 0);
	}
}

export function createEditorFactory({ pi, ctx, store, onTui }: BarContext) {
	return (tui: TUI, theme: EditorTheme, keybindings: KeybindingsManager) => {
		onTui?.(tui);
		return new ProgressEditor(
			tui,
			theme,
			keybindings,
			{ paddingX: 0 },
			() => readState(pi, ctx, store),
			() => ctx.ui.theme,
		);
	};
}
