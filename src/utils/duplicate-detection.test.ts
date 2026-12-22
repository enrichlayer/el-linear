import { describe, expect, it } from "vitest";
import type { LinearIssue } from "../types/linear.js";
import {
	DEFAULT_DUPLICATE_THRESHOLD,
	DEFAULT_HARD_BLOCK_THRESHOLD,
	DEFAULT_MIN_SHARED_TOKENS,
	formatDuplicateBlock,
	hasHardBlockingDuplicate,
	isTerminalIssueState,
	jaccardSimilarity,
	scoreDuplicateCandidates,
	sharedTokenCount,
	tokenizeTitle,
} from "./duplicate-detection.js";

/** Minimal LinearIssue factory — only the fields scoring/formatting read. */
function issue(
	identifier: string,
	title: string,
	overrides: Partial<LinearIssue> = {},
): LinearIssue {
	return {
		id: `id-${identifier}`,
		identifier,
		title,
		labels: [],
		priority: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		url: `https://linear.app/x/issue/${identifier}`,
		...overrides,
	};
}

describe("tokenizeTitle", () => {
	it("lowercases and splits on non-alphanumeric runs", () => {
		expect(tokenizeTitle("Migrate scripts/*.mjs to TypeScript")).toEqual(
			new Set(["migrate", "scripts", "mjs", "typescript"]),
		);
	});

	it("drops stopwords, numbers, and single-character tokens", () => {
		// "to", "from", "the" are stopwords; "52" is a number; "x" is too short.
		expect(tokenizeTitle("Move 52 templates from x the scripts")).toEqual(
			new Set(["move", "templates", "scripts"]),
		);
	});

	it("keeps distinctive action verbs while dropping generic CRUD boilerplate", () => {
		expect(tokenizeTitle("Migrate things")).toContain("migrate");
		expect(
			tokenizeTitle("Add fix update remove delete refactor clean"),
		).toEqual(new Set());
	});

	it("returns an empty set for a title with no salient tokens", () => {
		expect(tokenizeTitle("to the a of").size).toBe(0);
	});

	// DEV-4830 + DEV-18367: tool-name / CLI-scaffolding / workflow boilerplate
	// is dropped so it can't inflate Jaccard between distinct sibling issues.
	it("drops tool-name and CLI-scaffolding boilerplate tokens", () => {
		// el-linear splits to el + linear; both, plus add/issues/create/flag, go.
		expect(
			tokenizeTitle("Add --checkout flag to el-linear issues create"),
		).toEqual(new Set(["checkout"]));
		// el-git → el + git; command/cli scaffolding dropped.
		expect(tokenizeTitle("Standardize el-git pipeline watch command")).toEqual(
			new Set(["standardize", "pipeline", "watch"]),
		);
	});

	// DEV-18367: high-frequency engineering/Linear boilerplate tokens that caused
	// false positives across sibling refactoring and maintenance issues.
	it("drops engineering and Linear workflow boilerplate while keeping distinctive nouns (DEV-18367)", () => {
		expect(
			tokenizeTitle(
				"Cycle 4 Wave 2 Phase 1 Step 3 Slice Batch: Split decompose god file files into clean domain module modules (<500 LOC) with zero refactor fix add update remove delete check test tests in cli worker factory tools linear issue issues",
			),
		).toEqual(new Set());

		// Distinctive nouns, file/command names, error codes, and subsystems remain.
		expect(
			tokenizeTitle(
				"Cycle 4 Wave 1: Split god-file mr-merge.ts ECONNRESET retry handler in factory worker",
			),
		).toEqual(new Set(["mr", "merge", "ts", "econnreset", "retry", "handler"]));
	});

	it("keeps topical words that are merely tool suffixes", () => {
		// "research"/"telemetry" carry real signal — only the `el` prefix goes.
		const t = tokenizeTitle("Standardize el-research and el-telemetry output");
		expect(t).toContain("research");
		expect(t).toContain("telemetry");
		expect(t.has("el")).toBe(false);
	});

	// DEV-4830: an all-boilerplate title tokenizes to the empty set, so the gate
	// fails open (no candidates) — same posture as the non-Latin-script case.
	// Pinned so a future stopword-set edit can't silently turn it into a fire.
	it("tokenizes an all-boilerplate title to the empty set (fails open)", () => {
		expect(tokenizeTitle("Update el-git command flag").size).toBe(0);
		expect(
			scoreDuplicateCandidates("Update el-git command flag", [
				issue("X", "Update el-git command flag"),
			]),
		).toEqual([]);
	});
});

describe("jaccardSimilarity", () => {
	it("is 1 for identical sets", () => {
		expect(jaccardSimilarity(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
	});

	it("is 0 for disjoint sets", () => {
		expect(jaccardSimilarity(new Set(["a"]), new Set(["b"]))).toBe(0);
	});

	it("is 0 when either set is empty", () => {
		expect(jaccardSimilarity(new Set(), new Set(["a"]))).toBe(0);
		expect(jaccardSimilarity(new Set(["a"]), new Set())).toBe(0);
	});

	it("computes intersection over union", () => {
		// {a,b,c} ∩ {b,c,d} = 2 ; ∪ = 4 ; 0.5
		expect(
			jaccardSimilarity(new Set(["a", "b", "c"]), new Set(["b", "c", "d"])),
		).toBe(0.5);
	});
});

describe("scoreDuplicateCandidates — the motivating DEV-4816 ↔ DEV-4818 pair", () => {
	const NEW_TITLE = "Migrate remaining scripts/*.mjs to TypeScript (52 files)"; // DEV-4816
	const EXISTING = issue(
		"DEV-4818",
		"Migrate scripts/ generators and tests from .mjs to TypeScript (run via tsx)",
		{ state: { id: "s", name: "Todo" }, assignee: { id: "u", name: "Yury" } },
	);

	it("fires on the real duplicate pair at the default threshold", () => {
		const matches = scoreDuplicateCandidates(NEW_TITLE, [EXISTING]);
		expect(matches).toHaveLength(1);
		expect(matches[0].identifier).toBe("DEV-4818");
		// Jaccard for this pair is 0.50 (4/8 after dropping `files`/`tests`) —
		// above the 0.35 default and still below the 0.60 hard-block floor.
		expect(matches[0].score).toBeGreaterThanOrEqual(
			DEFAULT_DUPLICATE_THRESHOLD,
		);
		expect(matches[0].score).toBeCloseTo(0.5, 2);
		expect(matches[0].isTerminal).toBe(false);
	});

	it("carries state and assignee through for the block", () => {
		const [m] = scoreDuplicateCandidates(NEW_TITLE, [EXISTING]);
		expect(m.state).toBe("Todo");
		expect(m.assignee).toBe("Yury");
	});
});

describe("scoreDuplicateCandidates — does not false-positive on same-domain issues", () => {
	const NEW_TITLE = "Migrate remaining scripts/*.mjs to TypeScript";
	const SAME_DOMAIN = [
		issue("DEV-1159", "Migrate support guide from Notion"),
		issue("DEV-2036", "Migrate public docs to Fumadox app"),
		issue("FE-126", "Migrate proxycurl-web analytics to current stack"),
	];

	it("returns no matches for merely same-verb issues", () => {
		expect(scoreDuplicateCandidates(NEW_TITLE, SAME_DOMAIN)).toEqual([]);
	});

	// DEV-4830: the "Add --X flag to el-linear issues create" family scored
	// 0.45–0.60 on shared tool-name boilerplate alone (top false positives in
	// the 288-title precision sweep). Boilerplate stopwording drops the real
	// DEV-3665↔DEV-4050 pair to ~0.20 — well below the 0.35 default.
	it("does not flag the el-linear-issues-create flag family (DEV-4830)", () => {
		const matches = scoreDuplicateCandidates(
			"Add --checkout flag to el-linear issues create", // DEV-3665
			[
				issue(
					"DEV-4050",
					"Add --parent flag alias for --parent-ticket on el-linear issues create",
				),
				issue(
					"DEV-3347",
					"Add --due-date flag to el-linear issues create and update commands",
				),
			],
		);
		expect(matches).toEqual([]);
	});

	// Observed on real input (Ship-Use-Refine): a different-problem el-linear
	// tooling issue shares only the boilerplate tokens el/linear/issues/create
	// with a new "issues create" issue, scoring 0.31 — below the 0.35 default.
	// Locks in that boilerplate overlap alone does not block.
	it("does not flag a different-problem issue sharing only boilerplate tokens", () => {
		const matches = scoreDuplicateCandidates(
			"Add duplicate detection to el-linear issues create",
			[
				issue(
					"DEV-4057",
					"Improve el-linear issues create error messages with team-scoped suggestions",
				),
			],
		);
		expect(matches).toEqual([]);
	});

	// The genuine duplicate sharing >= 3 distinctive tokens DOES still fire.
	it("still flags a true open duplicate sharing >= 3 distinctive tokens", () => {
		const matches = scoreDuplicateCandidates(
			"Add duplicate detection guard to el-linear issues create",
			[
				issue(
					"DEV-3604",
					"Add projects create command with duplicate detection guard",
					{ state: { id: "s", name: "In Progress", type: "started" } },
				),
			],
		);
		expect(matches).toHaveLength(1);
		expect(matches[0].identifier).toBe("DEV-3604");
		expect(matches[0].isTerminal).toBe(false);
		expect(hasHardBlockingDuplicate(matches)).toBe(true);
	});

	// DEV-18367: sibling distinct refactor/chore issues (e.g. splitting two
	// different god-files, or closing two different subsystem gaps) must NOT
	// trigger false positives.
	it("does not flag sibling distinct refactor issues splitting different files (DEV-18367)", () => {
		const matches = scoreDuplicateCandidates(
			"Cycle 4 Wave 2: Split god-file cli/el-git/src/mr-merge.ts into clean domain modules (<500 LOC)",
			[
				issue(
					"DEV-18301",
					"Cycle 4 Wave 2: Split god-file cli/el-git/src/pipeline-watch.ts into clean domain modules (<500 LOC)",
				),
				issue(
					"DEV-18302",
					"Cycle 4 Wave 1: Decompose factory worker dispatch.ts into clean domain modules (<500 LOC)",
				),
			],
		);
		expect(matches).toEqual([]);
	});

	it("does not flag sibling distinct maintenance/gap-closing issues (DEV-18367)", () => {
		const matches = scoreDuplicateCandidates(
			"Phase 2 Step 3: Fix zero-coverage test check in factory worker oauth-token-refresh",
			[
				issue(
					"DEV-18310",
					"Phase 2 Step 3: Fix zero-coverage test check in factory worker webhook-signature-verifier",
				),
				issue(
					"DEV-18311",
					"Phase 2 Step 4: Remove dead batch slice code in factory worker sandbox-reaper",
				),
			],
		);
		expect(matches).toEqual([]);
	});

	// DEV-18367: short 1–2 token overlap never triggers even when Jaccard is 1.0.
	it("does not trigger on 1–2 shared distinctive tokens (intersection < 3) (DEV-18367)", () => {
		expect(DEFAULT_MIN_SHARED_TOKENS).toBe(3);
		// 1 shared token ("oauth") — Jaccard 1.0, intersection 1 → ignored.
		expect(
			scoreDuplicateCandidates("Fix oauth", [issue("DEV-1", "Update oauth")]),
		).toEqual([]);
		// 2 shared tokens ("duplicate", "detection") — Jaccard 1.0, intersection 2 → ignored.
		expect(
			scoreDuplicateCandidates(
				"Add duplicate detection to el-linear issues create",
				[issue("DEV-2", "Fix duplicate detection in el-linear issues")],
			),
		).toEqual([]);
		// 2 shared tokens ("split", "module" are stopwords anyway; even non-stopwords fail < 3).
		expect(
			scoreDuplicateCandidates("Refactor alpha bravo", [
				issue("DEV-3", "Clean alpha bravo"),
			]),
		).toEqual([]);
		// 3 shared distinctive tokens → triggers!
		const threeShared = scoreDuplicateCandidates(
			"Refactor alpha bravo charlie",
			[issue("DEV-4", "Clean alpha bravo charlie")],
		);
		expect(threeShared).toHaveLength(1);
		expect(threeShared[0].identifier).toBe("DEV-4");
		expect(threeShared[0].score).toBe(1);
	});
});

describe("isTerminalIssueState & hasHardBlockingDuplicate (DEV-18367)", () => {
	it("recognizes completed, canceled, and duplicate state.type values as terminal", () => {
		expect(
			isTerminalIssueState({ id: "s1", name: "Done", type: "completed" }),
		).toBe(true);
		expect(
			isTerminalIssueState({ id: "s2", name: "Shipped", type: "completed" }),
		).toBe(true);
		expect(
			isTerminalIssueState({ id: "s3", name: "Canceled", type: "canceled" }),
		).toBe(true);
		expect(
			isTerminalIssueState({ id: "s4", name: "Duplicate", type: "duplicate" }),
		).toBe(true);
		expect(
			isTerminalIssueState({ id: "s5", name: "In Progress", type: "started" }),
		).toBe(false);
		expect(
			isTerminalIssueState({ id: "s6", name: "Todo", type: "unstarted" }),
		).toBe(false);
		expect(
			isTerminalIssueState({ id: "s7", name: "Backlog", type: "backlog" }),
		).toBe(false);
		expect(
			isTerminalIssueState({ id: "s8", name: "Triage", type: "triage" }),
		).toBe(false);
		expect(isTerminalIssueState(undefined)).toBe(false);
	});

	it("falls back to state.name only when state.type is absent", () => {
		expect(isTerminalIssueState({ id: "s1", name: "Done" })).toBe(true);
		expect(isTerminalIssueState({ id: "s2", name: "Canceled" })).toBe(true);
		expect(isTerminalIssueState({ id: "s3", name: "Duplicate" })).toBe(true);
		expect(isTerminalIssueState({ id: "s4", name: "Todo" })).toBe(false);
		// Explicit state.type wins over name.
		expect(
			isTerminalIssueState({ id: "s5", name: "Done", type: "started" }),
		).toBe(false);
	});

	it("treats terminal-state matches as advisory-only even at similarity 1.0", () => {
		const title = "Rewrite onboarding email sequence for enterprise customers";
		const candidates = [
			issue("DEV-101", title, {
				state: { id: "s1", name: "Done", type: "completed" },
			}),
			issue("DEV-102", title, {
				state: { id: "s2", name: "Canceled", type: "canceled" },
			}),
			issue("DEV-103", title, {
				state: { id: "s3", name: "Duplicate", type: "duplicate" },
			}),
		];
		const matches = scoreDuplicateCandidates(title, candidates);
		expect(matches).toHaveLength(3);
		expect(matches.every((m) => m.isTerminal)).toBe(true);
		expect(hasHardBlockingDuplicate(matches)).toBe(false);
	});

	it("still hard-blocks when an open candidate meets the threshold alongside a terminal match", () => {
		const title = "Rewrite onboarding email sequence for new customers";
		const matches = scoreDuplicateCandidates(title, [
			issue("DEV-201", title, {
				state: { id: "s1", name: "Done", type: "completed" },
			}),
			issue(
				"DEV-202",
				"Rewrite onboarding email sequence for new enterprise customers",
				{ state: { id: "s2", name: "In Progress", type: "started" } },
			),
		]);
		expect(matches).toHaveLength(2);
		expect(matches[0].identifier).toBe("DEV-201");
		expect(matches[0].isTerminal).toBe(true);
		expect(matches[1].identifier).toBe("DEV-202");
		expect(matches[1].isTerminal).toBe(false);
		expect(hasHardBlockingDuplicate(matches)).toBe(true);
	});
});

describe("sharedTokenCount", () => {
	it("counts shared tokens between two sets", () => {
		expect(
			sharedTokenCount(new Set(["a", "b", "c"]), new Set(["b", "c", "d"])),
		).toBe(2);
		expect(sharedTokenCount(new Set(), new Set(["a"]))).toBe(0);
	});
});

describe("scoreDuplicateCandidates — general behavior", () => {
	it("sorts matches by descending similarity", () => {
		const newTitle = "Migrate onboarding email sequence templates";
		const candidates = [
			issue("A", "Migrate onboarding email templates for billing alerts"), // 4/7 ≈ 0.57
			issue("B", "Migrate onboarding email sequence templates now"), // 5/6 ≈ 0.83
		];
		const matches = scoreDuplicateCandidates(newTitle, candidates, 0.2);
		expect(matches.map((m) => m.identifier)).toEqual(["B", "A"]);
		expect(matches[0].score).toBeGreaterThanOrEqual(matches[1].score);
	});

	it("respects a custom threshold", () => {
		const newTitle = "alpha bravo charlie delta";
		const candidate = issue("C", "alpha bravo charlie echo foxtrot golf"); // ∩=3 ∪=7 → 0.43
		expect(scoreDuplicateCandidates(newTitle, [candidate], 0.5)).toEqual([]);
		expect(scoreDuplicateCandidates(newTitle, [candidate], 0.4)).toHaveLength(
			1,
		);
	});

	it("defaults missing state/assignee to a dash", () => {
		const [m] = scoreDuplicateCandidates(
			"alpha bravo charlie delta",
			[issue("D", "alpha bravo charlie echo")],
			0.2,
		);
		expect(m.state).toBe("—");
		expect(m.assignee).toBe("—");
		expect(m.isTerminal).toBe(false);
	});

	it("returns empty when the new title has no salient tokens", () => {
		expect(
			scoreDuplicateCandidates("to the a of", [issue("E", "Add real work")]),
		).toEqual([]);
	});
});

describe("formatDuplicateBlock", () => {
	it("lists candidates with id · title · state · assignee and similarity", () => {
		const block = formatDuplicateBlock([
			{
				identifier: "DEV-4818",
				title: "Migrate scripts to TypeScript",
				state: "Todo",
				assignee: "Yury",
				score: 0.4,
			},
		]);
		expect(block).toContain("DEV-4818");
		expect(block).toContain("Migrate scripts to TypeScript");
		expect(block).toContain("Todo");
		expect(block).toContain("Yury");
		expect(block).toContain("0.4");
		expect(block).toContain("--allow-duplicate");
	});

	// DEV-6205: "same work → comment" and "distinct → --allow-duplicate" omit the
	// most common real case — the new work is a PIECE of the match. Without the
	// --parent path the operator reuses the matched issue, and when that issue is
	// a multi-phase parent the branch inherits its id and merging auto-closes
	// unfinished work (what it cost on MAR-744). Both tiers must offer it: the
	// same misjudgement is available whether or not the gate blocked.
	it("offers the sub-issue path, naming the candidate, in block mode", () => {
		const block = formatDuplicateBlock([
			{
				identifier: "MAR-744",
				title: "t",
				state: "s",
				assignee: "a",
				score: 0.7,
			},
		]);
		expect(block).toContain("--parent MAR-744");
	});

	// The advisory tier runs PRE-POST but creation proceeds, so the issue exists
	// by the time this is read. "Re-run" would file a second issue -- which then
	// scores 1.0 against its own twin and hard-blocks. The remedy must attach the
	// issue that now exists, not create another. Pins the JSDoc invariant
	// ("no 're-run' -- there's nothing to re-run") that the first cut of DEV-6205
	// broke by putting the hint in the shared header.
	it("advisory mode says attach-the-existing-issue, never re-run", () => {
		const block = formatDuplicateBlock(
			[
				{
					identifier: "MAR-744",
					title: "t",
					state: "s",
					assignee: "a",
					score: 0.4,
				},
			],
			"advisory",
		);
		expect(block).toContain("issues update <new-id> --parent MAR-744");
		expect(block).not.toContain("re-run");
	});

	// With several candidates there is no single right parent to name, so the
	// hint stays a placeholder rather than arbitrarily picking one. Asserting
	// against BOTH identifiers so an implementation that grabs the last (or the
	// top-scoring) candidate fails too -- `not.toContain("--parent A")` alone
	// would pass an implementation that picked B.
	it("falls back to a placeholder --parent when several candidates match", () => {
		const block = formatDuplicateBlock([
			{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.5 },
			{ identifier: "B", title: "u", state: "s", assignee: "a", score: 0.4 },
		]);
		expect(block).toContain("--parent <id>");
		expect(block).not.toContain("--parent A");
		expect(block).not.toContain("--parent B");
	});

	// The three remedies are distinct: a genuine duplicate should still be
	// commented on, never re-filed as a child.
	it("keeps the comment-instead remedy alongside the sub-issue one", () => {
		const block = formatDuplicateBlock([
			{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.7 },
		]);
		expect(block).toContain("comment on it instead of creating a new issue");
		expect(block).toContain("--parent A");
		expect(block).toContain("--allow-duplicate");
	});

	it("uses singular vs plural wording", () => {
		const one = formatDuplicateBlock([
			{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.5 },
		]);
		const two = formatDuplicateBlock([
			{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.5 },
			{ identifier: "B", title: "u", state: "s", assignee: "a", score: 0.4 },
		]);
		expect(one).toContain("Possible duplicate issue found");
		expect(two).toContain("Possible duplicate issues found");
	});

	// DEV-5590: the advisory-tier message never blocks, so it must not say
	// "re-run" (there's nothing to re-run — creation already proceeded).
	it("defaults to block mode", () => {
		const block = formatDuplicateBlock([
			{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.7 },
		]);
		expect(block).toContain("re-run with --allow-duplicate to proceed");
	});

	it("advisory mode explains creation already proceeded", () => {
		const block = formatDuplicateBlock(
			[{ identifier: "A", title: "t", state: "s", assignee: "a", score: 0.4 }],
			"advisory",
		);
		expect(block).toContain("advisory only");
		expect(block).toContain("creation is proceeding");
		expect(block).not.toContain("re-run with --allow-duplicate to proceed");
		expect(block).toContain("--allow-duplicate");
	});
});

// DEV-5590: the hard-block threshold gates whether a fire is advisory-only
// (proceeds) or a real stop. Pinned above the detection floor and above the
// entire observed override-rate corpus (see the constant's docstring).
describe("DEFAULT_HARD_BLOCK_THRESHOLD", () => {
	it("sits strictly above the detection threshold", () => {
		expect(DEFAULT_HARD_BLOCK_THRESHOLD).toBeGreaterThan(
			DEFAULT_DUPLICATE_THRESHOLD,
		);
	});
});
