import type { ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { relative, resolve } from "node:path";

import type { GitStatus } from "./git.ts";

interface FooterData {
	getGitBranch(): string | null;
	getExtensionStatuses(): ReadonlyMap<string, string>;
	onBranchChange(callback: () => void): () => void;
}

export function formatCwd(cwd: string, home: string | undefined): string {
	if (!home) return cwd;
	const rel = relative(resolve(home), resolve(cwd));
	if (rel !== "" && !rel.startsWith("..") && !rel.startsWith("/")) {
		return `~/${rel}`;
	}
	return rel === "" ? "~" : cwd;
}

/**
 * `main *3 ↑1↓2` as colored segments: branch accent, dirty warning,
 * ahead success, behind warning (each part when non-zero). Colors are
 * the one place the footer breaks pi's all-dim convention.
 */
export function formatBranchSegments(
	branch: string,
	git: GitStatus | null,
): { text: string; color: ThemeColor }[] {
	const segments: { text: string; color: ThemeColor }[] = [{ text: branch, color: "accent" }];
	if (!git) return segments;
	if (git.dirty > 0) segments.push({ text: ` *${git.dirty}`, color: "warning" });
	if (git.ahead > 0) segments.push({ text: ` ↑${git.ahead}`, color: "success" });
	if (git.behind > 0) segments.push({ text: `↓${git.behind}`, color: "warning" });
	return segments;
}

/** `main` -> `main *3 ↑1↓2`: dirty count, ahead/behind (each when non-zero). */
export function formatBranch(branch: string, git: GitStatus | null): string {
	return formatBranchSegments(branch, git)
		.map((s) => s.text)
		.join("");
}

/**
 * Footer: path (+branch *dirty ↑ahead↓behind, +extension statuses) left;
 * `model · effort` right (moved here from the border bar; token/cache/cost
 * stats removed). Path, statuses, and the right label stay dim via
 * `theme.fg("dim")` per part (a reset inside one part would clear an outer
 * wrapped dim); the branch itself is color-coded (see
 * `formatBranchSegments`). Context used/total lives in the editor's bottom
 * bar.
 */
export function createFooter(
	ctx: ExtensionContext,
	getEffort: () => string | null,
	getGitStatus: () => GitStatus | null,
) {
	return (
		tui: TUI,
		theme: Theme,
		footerData: FooterData,
	): { render: (w: number) => string[]; invalidate: () => void; dispose: () => void } => {
		const unsubBranch = footerData.onBranchChange(() => tui.requestRender());

		// `truncateToWidth` appends a trailing SGR reset — strip it before
		// dimming, else the reset clears the dim partway through the part.
		const trunc = (text: string, w: number, ellipsis: string) =>
			truncateToWidth(text, w, ellipsis).replace(/\x1b\[0m$/u, "");

		return {
			invalidate() {},
			dispose() {
				unsubBranch();
			},
			render(width: number): string[] {
				let leftSegments: { text: string; color: ThemeColor }[] = [
					{
						text: formatCwd(ctx.cwd, process.env.HOME || process.env.USERPROFILE),
						color: "dim",
					},
				];
				const branch = footerData.getGitBranch();
				if (branch) {
					leftSegments.push(
						{ text: " (", color: "dim" },
						...formatBranchSegments(branch, getGitStatus()),
						{ text: ")", color: "dim" },
					);
				}
				const statuses = footerData.getExtensionStatuses();
				if (statuses.size > 0) {
					leftSegments.push({
						text: "  " + Array.from(statuses.values()).join("  "),
						color: "dim",
					});
				}
				let left = leftSegments.map((s) => s.text).join("");

				const model = ctx.model?.id ?? "";
				const effort = getEffort();
				let right = model && effort ? `${model} · ${effort}` : (effort ?? model);

				if (visibleWidth(left) + visibleWidth(right) > width - 2) {
					// Keep the right label intact; truncate the path first.
					const keepLeft = width - visibleWidth(right) - 2;
					if (keepLeft < 1) {
						left = "";
						leftSegments = [];
						right = trunc(right, width, "");
					} else if (visibleWidth(left) > keepLeft) {
						left = trunc(left, keepLeft, "…");
						leftSegments = [{ text: left, color: "dim" }];
					}
				}

				// Paint each segment separately — pi's way (resets would break one outer wrapper).
				const spaced =
					left && right
						? " ".repeat(width - visibleWidth(left) - visibleWidth(right))
						: "";
				const painted = leftSegments.map((s) => theme.fg(s.color, s.text)).join("");
				return [painted + spaced + theme.fg("dim", right)];
			},
		};
	};
}
