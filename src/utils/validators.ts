import type { LinearPriority } from "../types/linear.js";
import { invalidParameterError } from "./error-messages.js";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_V4_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Caller-selected issue identities must satisfy Linear's UUIDv4 input contract. */
export function validateIssueId(value: string): string {
	if (value.length !== 36 || !UUID_V4_RE.test(value)) {
		throw invalidParameterError("--issue-id", "must be a UUIDv4");
	}
	return value;
}

export function parsePositiveInt(value: string, flagName: string): number {
	const n = Number.parseInt(value, 10);
	if (Number.isNaN(n) || n < 1) {
		throw invalidParameterError(
			flagName,
			`"${value}" is not a positive integer`,
		);
	}
	return n;
}

/**
 * Parse a complexity estimate passed via `--estimate <points>` (DEV-18420).
 * Accepts non-negative integers only (`0` is validated against the team's
 * `issueEstimationAllowZero` setting when team metadata is available).
 */
export function parseEstimate(value: string): number {
	const trimmed = value.trim();
	if (!/^\d+$/.test(trimmed)) {
		throw invalidParameterError(
			"--estimate",
			`"${value}" is not a valid non-negative integer estimate.`,
		);
	}
	const n = Number.parseInt(trimmed, 10);
	if (!Number.isSafeInteger(n) || n < 0 || n > 100) {
		throw invalidParameterError(
			"--estimate",
			`"${value}" is out of range (expected an integer between 0 and 100).`,
		);
	}
	return n;
}

export interface TeamEstimationScale {
	key?: string | null;
	name?: string | null;
	issueEstimationType?: string | null;
	issueEstimationAllowZero?: boolean | null;
	issueEstimationExtended?: boolean | null;
}

/**
 * Return the allowed numeric estimates for a Linear team's native estimation
 * scale (`issueEstimationType`), or `null` when the scale type is unknown.
 * Returns `[]` when estimation is disabled (`notUsed`).
 */
export function allowedEstimatesForScale(
	scale: TeamEstimationScale,
): number[] | null {
	const type = scale.issueEstimationType;
	if (!type) return null;
	const extended = scale.issueEstimationExtended === true;
	const allowZero = scale.issueEstimationAllowZero === true;
	let base: number[] | null = null;
	switch (type) {
		case "notUsed":
			return [];
		case "fibonacci":
		case "tShirt":
			base = extended ? [1, 2, 3, 5, 8, 13, 21] : [1, 2, 3, 5, 8];
			break;
		case "exponential":
			base = extended ? [1, 2, 4, 8, 16, 32, 64] : [1, 2, 4, 8, 16];
			break;
		case "linear":
			base = extended ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5];
			break;
		default:
			return null;
	}
	return allowZero ? [0, ...base] : base;
}

/**
 * Validate a parsed estimate against the target Linear team's active scale.
 * Fails loudly when estimation is disabled on the team or when the value is
 * not on the team's configured scale.
 */
export function validateEstimateForTeamScale(
	estimate: number,
	scale: TeamEstimationScale,
): void {
	const allowed = allowedEstimatesForScale(scale);
	if (allowed === null) return;
	const teamLabel = scale.key || scale.name || "this team";
	if (allowed.length === 0) {
		throw invalidParameterError(
			"--estimate",
			`Team ${teamLabel} has Linear issue estimation disabled (issueEstimationType="notUsed"). Enable estimation on the team first.`,
		);
	}
	if (!allowed.includes(estimate)) {
		throw invalidParameterError(
			"--estimate",
			`"${estimate}" is not on team ${teamLabel}'s ${scale.issueEstimationType} scale. Allowed values: ${allowed.join(", ")}.`,
		);
	}
}

/**
 * Parse a single priority value (for `issues create --priority`, `issues update --priority`).
 *
 * Accepts:
 *   - keywords:  none | urgent | high | medium | normal | low
 *   - numbers:   0 (no priority), 1 (urgent), 2 (high), 3 (medium), 4 (low)
 *
 * Narrows arbitrary string input to the `LinearPriority` literal union so
 * downstream call sites get type-level guarantees that the value is in
 * range — no `as 0 | 1 | 2 | 3 | 4` cast at the boundary.
 */
export function validatePriority(value: string): LinearPriority {
	const asName = PRIORITY_NAMES[value.toLowerCase()];
	if (asName !== undefined) {
		return asName;
	}
	const n = Number.parseInt(value, 10);
	if (Number.isNaN(n) || n < 0 || n > 4) {
		throw invalidParameterError(
			"--priority",
			`"${value}" is not valid. Use names (none, urgent, high, medium/normal, low) or numbers (0-4).`,
		);
	}
	// The 0-4 range check above is what narrows `n` to LinearPriority;
	// TypeScript can't infer that automatically.
	return n as LinearPriority;
}

export function validateHexColor(value: string): string {
	if (!HEX_COLOR_RE.test(value)) {
		throw invalidParameterError(
			"--color",
			`"${value}" is not a valid hex color. Use #RRGGBB format (e.g. #e06666).`,
		);
	}
	return value;
}

export function validateIsoDate(value: string): string {
	if (!ISO_DATE_RE.test(value)) {
		throw invalidParameterError(
			"--target-date",
			`"${value}" is not a valid date. Use YYYY-MM-DD format.`,
		);
	}
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) {
		throw invalidParameterError(
			"--target-date",
			`"${value}" is not a valid date.`,
		);
	}
	return value;
}

/**
 * Split a comma-separated list into trimmed, non-empty items.
 *
 * Accepts `undefined` so call sites can pipe through commander's
 * optional flag values without an explicit truthy guard. `false`
 * (commander's representation of `--no-foo`) and empty string both
 * resolve to `[]`.
 */
export function splitList(value: string | undefined | null | false): string[] {
	if (!value) return [];
	return value
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

// Shared keyword → Linear priority number map. `none` and `0` mean "No priority"
// (Linear stores it as a real state, not absence). `1..4` are the rated priorities,
// `urgent` (1) being the highest.
const PRIORITY_NAMES: Record<string, LinearPriority> = {
	none: 0,
	urgent: 1,
	high: 2,
	medium: 3,
	normal: 3,
	low: 4,
};

export function parsePriorityFilter(value: string): LinearPriority[] {
	return splitList(value).map((item) => validatePriority(item));
}

export const PRIORITY_LABELS: Record<number, string> = {
	0: "No priority",
	1: "Urgent",
	2: "High",
	3: "Medium",
	4: "Low",
};
