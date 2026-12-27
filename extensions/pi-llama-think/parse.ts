/**
 * Pure chat-template reasoning-effort parsing. No I/O, no pi imports — unit-testable.
 *
 * Templates guard the effort with a Jinja `raise_exception`, in two shapes seen in the wild:
 *
 * Qwen-family — tuple guard:
 *   {%- set resolved_reasoning_effort = reasoning_effort|default('xhigh') %}
 *   {%- if resolved_reasoning_effort not in ('xhigh', 'medium', 'low') %}
 *       {{- raise_exception('Unexpected reasoning effort ' ~ reasoning_effort ~ ...) }}
 *   {%- endif %}
 *
 * Muse Glimmer — dict-map guard (no `enable_thinking`; reasoning is always on and the
 * effort only sets a numeric "Reasoning strength" hint injected into the system prompt):
 *   {%- set reasoning_effort = reasoning_effort | default('xhigh', true) %}
 *   {%- set reasoning_effort_map = {'low': 8, 'medium': 32, 'high': 256, 'xhigh': 512} %}
 *   {%- if not (reasoning_effort is string and reasoning_effort in reasoning_effort_map) %}
 *       {{- raise_exception('Unsupported reasoning_effort: ' ~ reasoning_effort ~ ...) }}
 *   {%- endif %}
 *
 * The guard tuple / map keys are the authoritative set of values the template accepts; any
 * other value makes the request fail server-side. We recover that set with plain string ops
 * (no Jinja lib) so the `/thinking` selector only offers levels the model will honor. When
 * llama.cpp's `chat_template_caps.reasoning_effort_levels` is present the caller prefers it
 * over this parse (see index.ts); this stays the fallback for builds without caps.
 */

/** Pi's thinking-level universe (off + the effort ladder). */
export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * Extract the reasoning-effort values a chat template accepts.
 *
 * Signals, in order: the `raise_exception` guard tuple (`not in (...)`); an effort→value
 * dict map (`reasoning_effort_map = {'low': 8, ...}`, keys are the accepted values);
 * fallback: a `reasoning_effort|default('<x>')` with no guard means only that single
 * value is safe. Returns `[]` when no effort machinery is detectable.
 */
export function parseEfforts(template: string): string[] {
	const guard = template.match(/reasoning_effort[\s\S]{0,400}?not in \(\s*([^)]+)\)/);
	if (guard) {
		const tokens = [...guard[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
		if (tokens.length > 0) return tokens;
	}
	const effortMap = template.match(/[\w]*effort[\w]*\s*=\s*\{([^}]+)\}/i);
	if (effortMap) {
		const keys = [...effortMap[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
		if (keys.length > 0) return keys;
	}
	const def = template.match(/reasoning_effort\s*\|\s*default\(\s*'([^']+)'/);
	return def ? [def[1]] : [];
}

/**
 * Weakest accepted effort: first match in pi's ladder order (minimal < low <
 * medium < ...). When no accepted effort is on the ladder (e.g. only `"auto"`),
 * fall back to the first listed effort — the discovery order is ascending in
 * practice (caps / dict-map) — rather than `"off"`, which always-thinking
 * templates reject.
 */
function weakestEffort(efforts: string[]): string | undefined {
	return LEVELS.find((level) => level !== "off" && efforts.includes(level)) ?? efforts[0];
}

/**
 * Map Pi's level universe onto the template's accepted efforts.
 * Any other level maps to itself only when the template accepts it, else `null` (hidden
 * from the selector).
 *
 * `off` maps to `"off"` (thinking disabled) when the template has an on/off switch
 * (`enable_thinking`). Always-thinking templates have none: omitting `reasoning_effort`
 * falls back to the template default (usually `xhigh`), so `off` instead maps to the
 * weakest accepted effort — explicit and minimal, never the default maximum. The caller
 * pairs this with `omitWhenOff` dropped from the effort kwarg.
 */
export function buildLevelMap(
	efforts: string[],
	options: { alwaysThinking?: boolean } = {},
): Record<string, string | null> {
	const map: Record<string, string | null> = {};
	for (const level of LEVELS) {
		if (level === "off") {
			map[level] =
				options.alwaysThinking && efforts.length > 0
					? (weakestEffort(efforts) ?? "off")
					: "off";
			continue;
		}
		map[level] = efforts.includes(level) ? level : null;
	}
	return map;
}
