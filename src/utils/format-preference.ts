/**
 * Pure format resolution for `--format`, `--json`, `--jq`/`--raw`, and
 * `EL_LINEAR_FORMAT` (DEV-17557).
 *
 * Precedence:
 *   1. Explicit `--format <kind>` on the CLI always wins.
 *   2. Explicit `--json` (or machine-oriented `--jq` / `--raw` when `--format`
 *      was not passed on the CLI) resolves to `"json"` so setting
 *      `EL_LINEAR_FORMAT=summary` in an agent shell never breaks `--jq`/`--raw`
 *      pipelines.
 *   3. `EL_LINEAR_FORMAT` env var (must be `"json"` or `"summary"`,
 *      case-insensitive; invalid values fail closed).
 *   4. Default `"json"`.
 */

export type GlobalOutputFormat = "json" | "summary";

export interface ResolveFormatInput {
	envFormat?: string;
	flagFormat?: string;
	formatFromCli: boolean;
	jqOrRaw?: boolean;
	jsonFlag?: boolean;
}

export type ResolveFormatResult =
	| { format: GlobalOutputFormat; ok: true }
	| { error: string; ok: false };

const PER_SUBCOMMAND_FORMATS = new Set(["table", "md", "markdown", "csv"]);

export function resolveEffectiveFormat(
	input: ResolveFormatInput,
): ResolveFormatResult {
	if (input.formatFromCli && typeof input.flagFormat === "string") {
		const fmt = input.flagFormat.trim().toLowerCase();
		if (fmt === "summary") {
			return { ok: true, format: "summary" };
		}
		if (fmt === "json" || PER_SUBCOMMAND_FORMATS.has(fmt)) {
			return { ok: true, format: "json" };
		}
		return {
			ok: false,
			error:
				`Unknown --format: "${input.flagFormat}". Use one of: json, summary` +
				" (per-command formats table/md/csv are also accepted on issues" +
				" list/search and projects list).",
		};
	}

	if (input.jsonFlag || input.jqOrRaw) {
		return { ok: true, format: "json" };
	}

	const envRaw = input.envFormat?.trim();
	if (envRaw) {
		const envFmt = envRaw.toLowerCase();
		if (envFmt === "summary" || envFmt === "json") {
			return { ok: true, format: envFmt };
		}
		return {
			ok: false,
			error: `Unknown EL_LINEAR_FORMAT: "${envRaw}". Use one of: json, summary.`,
		};
	}

	return { ok: true, format: "json" };
}
