---
name: linear-operations
description: "MUST be invoked before any el-linear CLI call. Covers el-linear syntax, label taxonomy, duplicate checking, issue creation conventions, and project management. Triggers on: \"create issue\", \"update issue\", \"search issues\", \"Linear\", \"el-linear\", \"label\", \"assign\". NOT for branch creation or full development workflows."
allowed-tools: Bash(el-linear:*), Bash(which:*), AskUserQuestion, Read
---

# Linear Operations

Use **`el-linear`** for all Linear access (`el-linear usage` or `el-linear <cmd> --help` for full syntax). Team-specific rules in a repo's `AGENTS.md` supplement these defaults.

## Output & read surfaces (never pipe JSON through `python3 -c`)

- **Default for chat/scanning:** pass `--format summary` (or set `EL_LINEAR_FORMAT=summary` in an agent shell; explicit `--format`, `--json`, `--jq`, and `--raw` still take precedence).
- **Quoting/citing rationale:** `--format summary` truncates descriptions — always use `--body` (full markdown) or `--field "<Section>"` (single heading, e.g. `"Done when"`) before citing what an issue states.
- **Comments:** `el-linear comments read <uuid|comment-hash|url> --body` and `el-linear comments list <ID> --body` (note: `--body` exits 1 when empty so silent drops are caught).
- **Terse writes:** pass `-q, --quiet` on `issues|comments create|update` for a single confirmation line.
- **Large markdown bodies:** use `--description-file`, `--body-file`, or `--content-file` (projects) to avoid shell-quoting bugs.
- **Syntax:** append `2>&1`; comma-separate `--labels "feature,backend"`; use `--jq` for filtering (not piped `jq` under zsh); check for `"error"` in JSON responses.

## Mandatory pre-creation rules

1. **Search first (including closed):** `el-linear issues search "<2-3 keywords>" --include-closed --format summary 2>&1` (backs up `el-linear`'s built-in duplicate gate with semantic review). Before filing "add command/flag X", verify absence via `el-catalog commands --search`.
2. **Open descriptions with the blocking `## Intake decision` block** (enforced by `el-linear` before POST):

```markdown
## Intake decision
- Needed: Yes — <why>
- Worth doing: Yes — <why value > cost>
- Existing work: <search run + result>
- Owner: <canonical owner>
- Placement: <team/project/repo/path>
- Decision: PROCEED
```

3. **Required fields (ask if unclear — never guess a project):** team, assignee, project, 1 type label (`feature|bug|refactor|chore|spike`) + domain labels, plain-language title starting with a matching verb, "Why we need this", and observable "Done when".
4. **Claim at creation when working it immediately:** pass `--claim` or `--status "In Progress"` (filing in Backlog/Todo leaves it eligible for unattended pickup).
5. **Cross-link generously:** pass `--related-to`, `--parent`, `--blocked-by`, or `--blocks` at create time (or `el-linear issues relate` afterwards).

## Status, branches & intermediate deliverables

- **Umbrella status is not delivery evidence:** neither `Canceled` nor `Done` children prove what shipped — check `el-linear issues related <ID>` and verify the merged MR / code.
- **Pre-work on existing issues:** confirm branch claim (`issues create --checkout` or `issues mark-branch <ID>`), project set, assignee set, and started status.
- **Intermediate Deliverable Rule:** merging a PR/MR whose branch carries an issue ID auto-closes that issue. For partial work, branch from a **sub-issue** so the parent stays open.
- **Checklists:** check off `- [x]` items in the description as you complete them while preserving the rest of the text.

## Detailed reference

Load [`references/patterns-and-gotchas.md`](references/patterns-and-gotchas.md) for the full verb/label tables, automated CLI gates (`bot` consent receipts, SOP parent gate, duplicate gate), auto-linking, `@mentions` verification (`mentions` field), attachments, and project management gotchas (`description` vs `content`, `projects add-team`, `project-updates`).
