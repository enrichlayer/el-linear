/**
 * Duplicate-issue detection — DEV-4823.
 *
 * Turns the MANDATORY-but-skippable duplicate check from the
 * `linear-operations` skill into a deterministic create-time gate, mirroring
 * the one `projects create` already has (DEV-3604). Before the create POST,
 * `issues create` searches the title's salient keywords and refuses (listing
 * the candidates) when a high-similarity open/recently-closed issue already
 * exists.
 *
 * The skill prose is skippable; this isn't. On 2026-06-19 a single session
 * filed two duplicates of in-flight work (DEV-4816 duped DEV-4818, opposite
 * decided approaches) because it claim-checked the *new* issue's branch
 * instead of searching for a pre-existing issue on the same topic. The
 * claim-check (`scripts/issue-claimed.mjs`, DEV-4666) only catches collisions
 * on the new issue's own id/branch — not a topically-identical issue with a
 * different number. This gate closes that gap.
 *
 * Scoring reuses the Jaccard keyword-overlap heuristic from the
 * `agent-efficiency-auditor` (DEV-4155): tokenize both titles, drop
 * stopwords/numbers, and score by |intersection| / |union| of the token sets.
 */

import { type LinearIssue, TERMINAL_STATE_TYPES } from "../types/linear.js";

/**
 * Default similarity threshold above which a candidate is treated as a
 * duplicate. Tuned against real workspace data so the motivating
 * DEV-4816 ↔ DEV-4818 pair (Jaccard 0.40 with the tokenization below) and the
 * genuine sibling DEV-3604 (0.44) fire, while merely same-domain issues do
 * not: two unrelated "Migrate …" titles sharing only the verb sit at ~0.14,
 * and a different-problem tooling issue sharing only boilerplate tokens
 * (`el-linear`/`issues`/`create`) measured 0.31 — both below 0.35.
 * Overridable via `config.validation.duplicateThreshold`.
 */
export const DEFAULT_DUPLICATE_THRESHOLD = 0.35;

/**
 * Threshold above which a candidate is a HARD block (creation refuses without
 * `--allow-duplicate`). Below this (but at/above {@link DEFAULT_DUPLICATE_THRESHOLD})
 * a candidate is ADVISORY ONLY — printed, but creation proceeds — DEV-5590.
 *
 * Why a second threshold instead of just retuning the first: `el-telemetry
 * gates` measured a 52.2% override rate on the single-threshold (0.35) gate
 * over 144 real fires. Analyzing the real ledger (`top_score` + `outcome` per
 * fire, no title text is ever recorded — el-linear collects nothing by
 * default) falsifies the obvious fix of "just raise the threshold": mean/
 * median `top_score` for `blocked` fires (0.414 / 0.40) and `overridden`
 * fires (0.421 / 0.40) are statistically indistinguishable, and simulating
 * every cutoff from 0.35 to 0.56 against the real corpus held the override
 * rate flat at 52–63% — *increasing* at some higher cutoffs. Score alone does
 * not separate genuine duplicates from legitimate distinct issues in this
 * workspace's real usage; no single threshold in the observed range is
 * better than a coin flip.
 *
 * Given that, blocking hard on a weak signal is worse than not blocking at
 * all: over half the stops were wrong. 0.6 sits above the entire analyzed
 * range (only 1/144 historical fires scored this high) and is reserved for
 * near-verbatim title overlap — at Jaccard >= 0.6, more than 6 of every 10
 * combined salient tokens are shared, which is a qualitatively different
 * (and much rarer) signal than the "shares a few topical words" fires that
 * dominate the false-positive population. This preserves a real backstop for
 * the obvious copy-paste case while no longer forcing a stop-and-override
 * ritual on the ambiguous 0.35-0.6 band, where the data shows we're wrong
 * about as often as we're right.
 *
 * Caveat for future tuning: this corpus has no title text, so it cannot
 * validate a *tokenization* fix (further stopwording per DEV-4830) — only a
 * threshold-shape fix. A real precision improvement (distinguishing WHICH
 * 0.35-0.6 fires are genuine) needs the title corpus, which is intentionally
 * not collected. Revisit if `el-telemetry gates` after this ships still shows
 * an unhealthy override rate on the >=0.6 hard-block tier specifically.
 * Overridable via `config.validation.duplicateHardBlockThreshold`.
 */
export const DEFAULT_HARD_BLOCK_THRESHOLD = 0.6;

/**
 * Minimum number of shared non-stopword tokens required before a candidate can
 * trigger either an advisory warning or a hard block — DEV-18367.
 *
 * Telemetry measured a 65.8% override rate over 60d on `issues-create-dup`
 * even after DEV-5590 raised the hard-block threshold to 0.6: short or heavily
 * stopworded titles sharing only 1–2 generic words can still produce a high
 * Jaccard ratio (e.g. 2/2 = 1.0 or 2/3 = 0.67). Requiring at least 3 shared
 * distinctive tokens eliminates short-overlap false positives while keeping
 * genuine multi-token duplicates intact.
 */
export const DEFAULT_MIN_SHARED_TOKENS = 3;

/**
 * Function words and issue-boilerplate tokens that carry no topical signal.
 * Dropping them keeps the Jaccard score driven by the distinctive nouns
 * (`scripts`, `mjs`, `typescript`) rather than by glue words every title
 * shares. Distinctive action verbs (`migrate`, `rewrite`, …) remain salient,
 * while high-frequency generic CRUD/refactor verbs are dropped in
 * {@link BOILERPLATE_STOPWORDS}.
 */
const STOPWORDS = new Set([
	"a",
	"an",
	"and",
	"as",
	"at",
	"but",
	"by",
	"for",
	"from",
	"in",
	"into",
	"of",
	"off",
	"on",
	"or",
	"out",
	"over",
	"per",
	"the",
	"then",
	"to",
	"via",
	"vs",
	"with",
	"without",
]);

/**
 * Tool-name, CLI-scaffolding, and engineering-workflow boilerplate — DEV-4830,
 * expanded in DEV-18367. These tokens appear in a large fraction of workspace
 * titles ("Add --X flag to el-linear issues create", "Cycle 3 Wave 2: Split
 * god-file … into domain modules (<500 LOC)", "Fix zero-coverage test check in
 * factory worker …") regardless of topic, so they inflate Jaccard between
 * genuinely distinct sibling issues that merely share a workflow or command
 * surface.
 *
 * Note the el-tool prefixes split on `-` first, so `el-linear` arrives here as
 * `el` + `linear`; both fragments are listed. Topical words that happen to be
 * tool *suffixes* (`research`, `telemetry`, `audit`, …) and distinctive nouns,
 * file/command names, error codes, and subsystems are deliberately NOT listed
 * so real duplicates remain caught.
 */
const BOILERPLATE_STOPWORDS = new Set([
	// CLI / el-tool scaffolding (DEV-4830)
	"el",
	"cli",
	"command",
	"commands",
	"subcommand",
	"flag",
	"flags",
	"option",
	"options",
	"arg",
	"args",
	"linear",
	"git",
	"issue",
	"issues",
	"create",
	"update",
	// Engineering / Linear workflow boilerplate (DEV-18367)
	"add",
	"batch",
	"check",
	"clean",
	"cycle",
	"decompose",
	"delete",
	"domain",
	"factory",
	"file",
	"files",
	"fix",
	"god",
	"loc",
	"module",
	"modules",
	"phase",
	"refactor",
	"remove",
	"slice",
	"split",
	"step",
	"test",
	"tests",
	"tools",
	"wave",
	"worker",
	"zero",
]);

/**
 * Fallback state-name set used only when `issue.state.type` is absent (for
 * example, legacy fixtures or partial query shapes). When `state.type` is
 * present — always true on real Linear API responses — `TERMINAL_STATE_TYPES`
 * is authoritative.
 */
const TERMINAL_STATE_NAMES = new Set([
	"done",
	"completed",
	"canceled",
	"cancelled",
	"duplicate",
]);

/**
 * Whether an issue's workflow state is terminal (`completed` / `canceled` /
 * `duplicate`). Terminal-state matches are advisory-only in the create-time
 * duplicate gate and never hard-block creation (DEV-18367).
 */
export function isTerminalIssueState(state?: LinearIssue["state"]): boolean {
	if (!state) {
		return false;
	}
	if (state.type) {
		return TERMINAL_STATE_TYPES.includes(state.type.toLowerCase());
	}
	return TERMINAL_STATE_NAMES.has(state.name.trim().toLowerCase());
}

/**
 * The one CLI flag that lets a HARD-BLOCKED create proceed.
 *
 * Exported so the remedy copy in {@link formatDuplicateBlock} is BUILT from the
 * same constant the gate honors, rather than restating it. DEV-6205 shipped a
 * remedy naming `--parent <id>` alone — a flag the gate never reads — so the
 * message promised an outcome the command refused. Deriving the copy from this
 * constant makes that class of drift a compile-time concern instead of a
 * proofreading one.
 */
export const DUPLICATE_GATE_OVERRIDE_FLAG = "--allow-duplicate";

/**
 * Does this parsed option set clear the duplicate gate's HARD block?
 *
 * The single source of truth for the escape set, consumed by the gate itself
 * (`enforceNoDuplicateIssue`) and asserted against the rendered remedy copy by
 * the composition test. Note `--skip-validation` also bypasses, but it returns
 * long before scoring (it skips ALL field validation), so it is not part of the
 * hard-block decision this predicate models and is deliberately not offered as
 * a remedy.
 */
export function bypassesDuplicateHardBlock(options: {
	allowDuplicate?: unknown;
}): boolean {
	return Boolean(options.allowDuplicate);
}

/** A scored duplicate candidate, ready to print in the block. */
export interface DuplicateCandidate {
	identifier: string;
	title: string;
	state: string;
	assignee: string;
	/** Jaccard similarity in [0, 1], rounded to 2 dp for display. */
	score: number;
	/**
	 * True when the candidate is in a terminal workflow state
	 * (`completed` / `canceled` / `duplicate`). Terminal-state matches stay
	 * advisory-only and never hard-block creation (DEV-18367).
	 */
	isTerminal?: boolean;
}

/**
 * Tokenize a title into a set of salient lowercase keywords.
 *
 * Splits on any run of non-alphanumeric characters (so `scripts/*.mjs` →
 * `scripts`, `mjs`), lowercases, then drops English stopwords, tool-name /
 * CLI-scaffolding and engineering-workflow boilerplate (DEV-4830, DEV-18367),
 * pure numbers (`52 files` → dropped), and single-character tokens. Returns a
 * Set so downstream set algebra is direct.
 *
 * Scope: ASCII `[a-z0-9]` only — a title written entirely in a non-Latin
 * script (Cyrillic, CJK, …) tokenizes to the empty set, so the gate fails
 * open (no candidates, never a false positive) and the manual dup check
 * carries it. Acceptable given the workspace's title language.
 */
export function tokenizeTitle(title: string): Set<string> {
	const tokens = title
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(
			(t) =>
				t.length >= 2 &&
				!STOPWORDS.has(t) &&
				!BOILERPLATE_STOPWORDS.has(t) &&
				!/^\d+$/.test(t),
		);
	return new Set(tokens);
}

/**
 * Number of shared tokens between two token sets: |a ∩ b|.
 */
export function sharedTokenCount(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 || b.size === 0) {
		return 0;
	}
	let intersection = 0;
	for (const token of a) {
		if (b.has(token)) {
			intersection++;
		}
	}
	return intersection;
}

/**
 * Jaccard similarity of two token sets: |intersection| / |union|.
 * Returns 0 when either set is empty (no signal to compare).
 */
export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 || b.size === 0) {
		return 0;
	}
	const intersection = sharedTokenCount(a, b);
	const union = a.size + b.size - intersection;
	return union === 0 ? 0 : intersection / union;
}

/**
 * Score candidate issues against a proposed title and return those with at
 * least `minSharedTokens` shared distinctive tokens and Jaccard similarity at
 * or above `threshold`, sorted by descending similarity (highest first).
 * Candidates with an unparseable/empty title are skipped. `score` is rounded
 * to 2 dp for stable display and tests.
 */
export function scoreDuplicateCandidates(
	title: string,
	candidates: LinearIssue[],
	threshold: number = DEFAULT_DUPLICATE_THRESHOLD,
	minSharedTokens: number = DEFAULT_MIN_SHARED_TOKENS,
): DuplicateCandidate[] {
	const titleTokens = tokenizeTitle(title);
	if (titleTokens.size < minSharedTokens) {
		return [];
	}

	const scored: DuplicateCandidate[] = [];
	for (const issue of candidates) {
		const candidateTokens = tokenizeTitle(issue.title);
		const intersection = sharedTokenCount(titleTokens, candidateTokens);
		if (intersection < minSharedTokens) {
			continue;
		}
		const union = titleTokens.size + candidateTokens.size - intersection;
		const score = union === 0 ? 0 : intersection / union;
		if (score >= threshold) {
			scored.push({
				identifier: issue.identifier,
				title: issue.title,
				state: issue.state?.name ?? "—",
				assignee: issue.assignee?.name ?? "—",
				score: Math.round(score * 100) / 100,
				isTerminal: isTerminalIssueState(issue.state),
			});
		}
	}

	scored.sort((a, b) => b.score - a.score);
	return scored;
}

/**
 * Whether a scored candidate list contains at least one non-terminal issue
 * meeting `hardBlockThreshold`. Terminal-state candidates (`completed`,
 * `canceled`, `duplicate`) are always advisory-only and never hard-block
 * creation (DEV-18367).
 */
export function hasHardBlockingDuplicate(
	candidates: DuplicateCandidate[],
	hardBlockThreshold: number = DEFAULT_HARD_BLOCK_THRESHOLD,
): boolean {
	return candidates.some(
		(candidate) =>
			!candidate.isTerminal && candidate.score >= hardBlockThreshold,
	);
}

/**
 * Render the human/agent-facing block listing duplicate candidates, matching
 * the shape of the validation "Suggestions:" blocks (id · title · state ·
 * assignee).
 *
 * `mode: "block"` (default) is the body of the thrown error when the gate
 * hard-blocks (score >= the hard-block threshold — DEV-5590). `mode:
 * "advisory"` is printed as a warning when the score is below the hard-block
 * threshold: creation already proceeded, so the trailing hint differs (no
 * "re-run" — there's nothing to re-run).
 *
 * Three remedies, not two (DEV-6205). "Same work → comment" and "distinct →
 * --allow-duplicate" leave out the most common real case: the new work is a
 * piece of the match — neither a duplicate of it nor unrelated to it. Offering
 * only the two extremes pushes the operator toward reusing the matched issue,
 * which is actively harmful when that issue is a multi-phase parent: the branch
 * then carries the parent's id, and merging it auto-closes work that isn't done.
 * That is not hypothetical — it is what the omission cost on MAR-744, where a
 * findings pack was filed against a six-criterion parent because `--parent` was
 * never mentioned.
 *
 * The sub-issue remedy is per-tier, NOT shared, because the two tiers are at
 * opposite sides of the create:
 *
 * - **block** — creation was refused, so the remedy is a re-run. `--parent`
 *   alone does NOT satisfy the gate ({@link bypassesDuplicateHardBlock} reads
 *   only `allowDuplicate`), so the copy is built from
 *   {@link DUPLICATE_GATE_OVERRIDE_FLAG} and names both flags. A message that
 *   names a command the gate then refuses is the DEV-6205 bug one level down;
 *   the composition test parses this copy through the real CLI and asserts it
 *   actually clears the gate.
 * - **advisory** — creation ALREADY proceeded, so there is nothing to re-run
 *   and a re-run would file a second issue (which then scores 1.0 against its
 *   own twin and hard-blocks). The remedy is to attach the issue that now
 *   exists, via `issues update`.
 */
export function formatDuplicateBlock(
	candidates: DuplicateCandidate[],
	mode: "block" | "advisory" = "block",
): string {
	const lines = candidates.map(
		(c) =>
			`    ${c.identifier} · ${c.title} · ${c.state} · ${c.assignee}  (similarity ${c.score})`,
	);
	// Name the parent when there is exactly one candidate; with several there is
	// no single right parent, and silently picking the top score would invite a
	// wrong one.
	const parentRef = candidates.length === 1 ? candidates[0].identifier : "<id>";
	const header =
		`Possible duplicate issue${candidates.length > 1 ? "s" : ""} found ` +
		"(by title-keyword overlap):\n" +
		`${lines.join("\n")}\n\n` +
		"  If one of these is the same work, comment on it instead of creating a new issue.\n";
	if (mode === "advisory") {
		return (
			header +
			"  If this is a piece of one of them rather than a duplicate, attach it with " +
			`\`issues update <new-id> --parent ${parentRef}\`.\n` +
			"  This is advisory only (DEV-5590) — creation is proceeding. Pass " +
			"--allow-duplicate to silence this notice next time."
		);
	}
	return (
		header +
		"  If this is a piece of one of them rather than a duplicate, re-run with " +
		`--parent ${parentRef} ${DUPLICATE_GATE_OVERRIDE_FLAG} to file it as a sub-issue.\n` +
		`  If this is genuinely distinct, re-run with ${DUPLICATE_GATE_OVERRIDE_FLAG} to proceed ` +
		"(and consider --related-to to link the related issue)."
	);
}
