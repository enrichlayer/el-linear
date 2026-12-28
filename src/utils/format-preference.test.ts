import { describe, expect, it } from "vitest";
import { resolveEffectiveFormat } from "./format-preference.js";

describe("resolveEffectiveFormat", () => {
	it("defaults to json when neither CLI flag nor EL_LINEAR_FORMAT is set", () => {
		expect(
			resolveEffectiveFormat({ formatFromCli: false, flagFormat: "json" }),
		).toEqual({ ok: true, format: "json" });
	});

	it("honors EL_LINEAR_FORMAT=summary when --format is not explicitly passed", () => {
		expect(
			resolveEffectiveFormat({
				formatFromCli: false,
				flagFormat: "json",
				envFormat: "summary",
			}),
		).toEqual({ ok: true, format: "summary" });
	});

	it("lets explicit --format win over EL_LINEAR_FORMAT", () => {
		expect(
			resolveEffectiveFormat({
				formatFromCli: true,
				flagFormat: "json",
				envFormat: "summary",
			}),
		).toEqual({ ok: true, format: "json" });
		expect(
			resolveEffectiveFormat({
				formatFromCli: true,
				flagFormat: "summary",
				envFormat: "json",
			}),
		).toEqual({ ok: true, format: "summary" });
	});

	it("lets --json, --jq, or --raw override EL_LINEAR_FORMAT=summary cleanly", () => {
		expect(
			resolveEffectiveFormat({
				formatFromCli: false,
				envFormat: "summary",
				jsonFlag: true,
			}),
		).toEqual({ ok: true, format: "json" });
		expect(
			resolveEffectiveFormat({
				formatFromCli: false,
				envFormat: "summary",
				jqOrRaw: true,
			}),
		).toEqual({ ok: true, format: "json" });
	});

	it("accepts per-subcommand formats (table/md/csv) when passed via --format", () => {
		expect(
			resolveEffectiveFormat({ formatFromCli: true, flagFormat: "table" }),
		).toEqual({ ok: true, format: "json" });
	});

	it("fails closed on invalid --format or invalid EL_LINEAR_FORMAT", () => {
		const badFlag = resolveEffectiveFormat({
			formatFromCli: true,
			flagFormat: "xml",
		});
		expect(badFlag.ok).toBe(false);
		if (!badFlag.ok) {
			expect(badFlag.error).toContain('Unknown --format: "xml"');
		}

		const badEnv = resolveEffectiveFormat({
			formatFromCli: false,
			envFormat: "yaml",
		});
		expect(badEnv.ok).toBe(false);
		if (!badEnv.ok) {
			expect(badEnv.error).toContain('Unknown EL_LINEAR_FORMAT: "yaml"');
		}
	});
});
