# Linear Operations — Patterns, Taxonomy & Gotchas

Companion reference for [`SKILL.md`](../SKILL.md).

## Label taxonomy & title conventions

- **Type labels (required, exactly 1):** `feature`, `bug`, `refactor`, `chore`, `spike` (customizable via `validation.typeLabels`).
- **Title verbs matching type label:**
  - `bug`: Fix, Resolve, Patch, Handle, Address, Correct
  - `feature`: Add, Build, Create, Implement, Enable, Ship, Launch, Design, Wire, Integrate
  - `chore`: Update, Remove, Clean, Migrate, Deploy, Rotate, Configure, Document, Review, Publish, Standardize, Upgrade
  - `spike`: Research, Investigate, Explore, Evaluate, Audit, Benchmark
  - `refactor`: Refactor, Restructure, Extract, Decouple, Simplify
- **Plain-language titles:** Lead with the user/team problem in plain language; put internal symbol names, env vars, and file paths in the description body. Recognize familiar proper nouns (`Vault`, `CI`, `OAuth`, CLI names).
- **Term enforcement (`config.terms`):** Flags rejected brand spellings (tolerates URLs/file paths); fails in `--strict` mode.
- **Create missing domain labels liberally:** `el-linear labels create "my-label" --team ENG`.

## Automated gates enforced by `el-linear`

- **Intake decision gate:** Blocks `issues create` unless the description opens with `## Intake decision` (escape hatch for human-approved exceptions: `--allow-missing-intake-decision`).
- **Duplicate detection gate (`DEV-4823`):** Searches closed + open issues by title keywords before `issues create` and blocks above Jaccard threshold `0.35` (narrow override: `--allow-duplicate`).
- **SOP-label parent gate (`DEV-5378`, opt-in):** When `validation.sopLabelParentGate: true`, SOP-labeled issues must point `--parent` or `--related-to` at an existing SOP issue (narrow override: `--allow-unparented-sop`).
- **Label advisor & consent receipt gate (`bot`):** When `labelAdvisor.command` is configured, `issues create` consults it and applies returned labels (opt out with `--no-label-advisor`). Under `validation.consentReceiptGate`, never pass `--labels bot` on create — let the advisor apply it with the `<!-- el-intake-decision:v1 {...} -->` receipt, or for an existing issue use `el-bot linear-consent <ID> --automatic-implementation --reason "<why>"`. No override flag exists.

## Relations, auto-linking & `@mentions`

- **Auto-linking:** `issues create|update` and `comments create|update` wrap valid bare issue IDs as links and add sidebar relations (`blocked by` / `depends on` → `blocks`, `duplicates` → `duplicate`; opt out with `--no-auto-link`). Backfill with `el-linear issues link-references <ID> [--include-comments] [--dry-run]`.
- **Cross-linking (`DEV-5853`):** Link proactively (`--related-to`, `--blocks`, `--blocked-by`, `--duplicate-of`) at create time or via `el-linear issues relate`. Treat `relation_candidates:` warnings in search output as a convenience list. Only pause to ask the user if the auto-mode permission classifier actually blocks a post-hoc `relate` call.
- **Existence check (`DEV-5097`):** Before filing "add flag/command/guard X", check `el-catalog commands --search "<intent>"` and `<cli> --help` (never treat silent raw `grep` output as proof of absence).
- **`@Mentions` in comments (`DEV-4987`):** Explicit `@name` and configured bare capitalized team names resolve into structured `bodyData` mentions (`--no-auto-mention` opts out). Always check the returned `mentions` field (`resolved`, `unresolved`, `delivered`) and stderr warnings — an unresolved handle or `delivered: false` sent no notification.

## Attachments, `--claude`, and project gotchas

- **Attachments:** Use `el-linear attachments list|read|download <ID>` instead of constructing authenticated `curl` calls.
- **`--claude` flag:** Sugar for `--labels claude` (delegated for autonomous execution).
- **Projects have two text fields:** Always populate both `description` (≤255 chars, list summary) and `content` (full markdown body, via `--content-file`).
- **Cross-team projects:** Add a team with `el-linear projects add-team "<Project>" <TEAM>`; never overwrite `teamIds` via raw `projectUpdate`.
- **Project updates vs edits:** `el-linear project-updates create --project "<name>" --body-file <path> --health onTrack|atRisk|offTrack` posts a status update (distinct from `projects update` and `documents create`).
- **Project discovery:** Never substitute a different project silently if a user-named project doesn't appear — drop filters, bump `--limit`, or ask. URLs and `<slug>-<12-hex>` IDs work directly with `--project`.
- **Common errors:** "Label not found" → `labels list --team X`; "Label is a group label" → use a child label; "Project not in same team" → `projects add-team`; "User not found" → `users list --active`. Do not retry failed mutations blindly.
