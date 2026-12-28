import { describe, expect, it } from "vitest";
import { formatIssueSummary } from "./formatters/summary.js";
import {
	allowedEstimatesForScale,
	parseEstimate,
	validateEstimateForTeamScale,
} from "./validators.js";

describe("estimate parsing and Linear team scale validation (DEV-18420)", () => {
	it("parses valid non-negative integer estimates and rejects malformed values", () => {
		expect(parseEstimate("1")).toBe(1);
		expect(parseEstimate("5")).toBe(5);
		expect(parseEstimate("0")).toBe(0);
		expect(() => parseEstimate("-1")).toThrow(/--estimate/);
		expect(() => parseEstimate("2.5")).toThrow(/--estimate/);
		expect(() => parseEstimate("large")).toThrow(/--estimate/);
		expect(() => parseEstimate("101")).toThrow(/--estimate/);
	});

	it("resolves Linear native scales with allowZero and extended modifiers", () => {
		expect(
			allowedEstimatesForScale({
				issueEstimationType: "fibonacci",
				issueEstimationAllowZero: false,
				issueEstimationExtended: false,
			}),
		).toEqual([1, 2, 3, 5, 8]);

		expect(
			allowedEstimatesForScale({
				issueEstimationType: "fibonacci",
				issueEstimationAllowZero: true,
				issueEstimationExtended: true,
			}),
		).toEqual([0, 1, 2, 3, 5, 8, 13, 21]);

		expect(
			allowedEstimatesForScale({
				issueEstimationType: "exponential",
				issueEstimationAllowZero: false,
				issueEstimationExtended: false,
			}),
		).toEqual([1, 2, 4, 8, 16]);

		expect(
			allowedEstimatesForScale({
				issueEstimationType: "linear",
				issueEstimationAllowZero: false,
				issueEstimationExtended: false,
			}),
		).toEqual([1, 2, 3, 4, 5]);

		expect(
			allowedEstimatesForScale({
				issueEstimationType: "notUsed",
			}),
		).toEqual([]);
	});

	it("validates estimates against a team scale and fails loudly when disabled or off-scale", () => {
		const fib = {
			key: "DEV",
			issueEstimationType: "fibonacci",
			issueEstimationAllowZero: false,
			issueEstimationExtended: false,
		};
		expect(() => validateEstimateForTeamScale(3, fib)).not.toThrow();
		expect(() => validateEstimateForTeamScale(4, fib)).toThrow(
			/Allowed values: 1, 2, 3, 5, 8/,
		);
		expect(() => validateEstimateForTeamScale(0, fib)).toThrow(
			/Allowed values: 1, 2, 3, 5, 8/,
		);

		expect(() =>
			validateEstimateForTeamScale(3, {
				key: "ADM",
				issueEstimationType: "notUsed",
			}),
		).toThrow(/disabled/);
	});

	it("shows Estimate in formatIssueSummary when set and keeps historic output when unset", () => {
		const withEstimate = formatIssueSummary({
			identifier: "DEV-18420",
			title: "Add estimate",
			state: { name: "In Progress" },
			estimate: 3,
			url: "https://linear.app/verticalint/issue/DEV-18420",
		});
		expect(withEstimate).toContain("Estimate");
		expect(withEstimate).toContain("3");

		const withoutEstimate = formatIssueSummary({
			identifier: "DEV-18420",
			title: "Add estimate",
			state: { name: "In Progress" },
			estimate: null,
			url: "https://linear.app/verticalint/issue/DEV-18420",
		});
		expect(withoutEstimate).not.toContain("Estimate");
	});
});
