import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createTestProgram,
	runCommand,
	suppressExit,
} from "../__tests__/test-helpers.js";

// -- Mock function declarations (before vi.mock) --

const mockResolveIssueId = vi.fn();
const mockLinearService = {
	resolveIssueId: mockResolveIssueId,
};

vi.mock("../utils/linear-service.js", () => ({
	createLinearService: vi.fn().mockResolvedValue(mockLinearService),
}));

const mockRawRequest = vi.fn();
vi.mock("../utils/graphql-service.js", () => ({
	createGraphQLService: vi.fn(async () => ({ rawRequest: mockRawRequest })),
}));

const mockListAttachments = vi.fn();
const mockCreateAttachment = vi.fn();
const mockDeleteAttachment = vi.fn();
const mockAttachmentsService = {
	listAttachments: mockListAttachments,
	createAttachment: mockCreateAttachment,
	deleteAttachment: mockDeleteAttachment,
};

vi.mock("../utils/graphql-attachments-service.js", () => ({
	createGraphQLAttachmentsService: vi
		.fn()
		.mockResolvedValue(mockAttachmentsService),
}));

const mockUploadFile = vi.fn();
const mockDownloadFile = vi.fn();
const mockReadTextFile = vi.fn();
const mockFileServiceInstance = {
	uploadFile: mockUploadFile,
	downloadFile: mockDownloadFile,
	readTextFile: mockReadTextFile,
};

vi.mock("../utils/file-service.js", () => ({
	createFileService: vi.fn().mockResolvedValue(mockFileServiceInstance),
	FileService: class {
		uploadFile = mockUploadFile;
		downloadFile = mockDownloadFile;
		readTextFile = mockReadTextFile;
	},
}));

vi.mock("../utils/auth.js", () => ({
	getApiToken: vi.fn().mockReturnValue("test-token"),
}));

const mockOutputSuccess = vi.fn();
vi.mock("../utils/output.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../utils/output.js")>();
	return { ...actual, outputSuccess: mockOutputSuccess };
});

const { setupAttachmentsCommands } = await import("./attachments.js");

describe("attachments commands", () => {
	let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.clearAllMocks();
		suppressExit();
		consoleErrorSpy = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		vi.spyOn(process.stderr, "write").mockImplementation(() => true);
	});

	describe("attachments list", () => {
		it("resolves issue ID and lists attachments", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			const attachments = [
				{ id: "att-1", title: "file.pdf", url: "https://example.com/file.pdf" },
				{
					id: "att-2",
					title: "image.png",
					url: "https://example.com/image.png",
				},
			];
			mockListAttachments.mockResolvedValue(attachments);

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, ["attachments", "list", "ISSUE-1"]);

			expect(mockResolveIssueId).toHaveBeenCalledWith("ISSUE-1");
			expect(mockListAttachments).toHaveBeenCalledWith("issue-uuid-1");
			expect(mockOutputSuccess).toHaveBeenCalledWith({
				data: attachments,
				meta: { count: attachments.length },
			});
		});

		it("respects --limit option", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			const attachments = [{ id: "att-1" }, { id: "att-2" }, { id: "att-3" }];
			mockListAttachments.mockResolvedValue(attachments);

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"list",
				"ISSUE-1",
				"--limit",
				"2",
			]);

			expect(mockOutputSuccess).toHaveBeenCalledWith({
				data: [{ id: "att-1" }, { id: "att-2" }],
				meta: { count: 2 },
			});
		});
	});

	describe("attachments delete", () => {
		it("deletes an attachment and outputs success", async () => {
			mockDeleteAttachment.mockResolvedValue(undefined);

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, ["attachments", "delete", "att-1"]);

			expect(mockDeleteAttachment).toHaveBeenCalledWith("att-1");
			expect(mockOutputSuccess).toHaveBeenCalledWith({
				success: true,
				message: "Attachment deleted",
			});
		});
	});

	describe("attachments read", () => {
		it("resolves an attachment by ID and writes text to stdout", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockListAttachments.mockResolvedValue([
				{
					id: "att-1",
					title: "report.html",
					url: "https://uploads.linear.app/report",
				},
			]);
			mockReadTextFile.mockResolvedValue({
				success: true,
				content: "<h1>Report</h1>",
				contentType: "text/html",
			});

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, ["attachments", "read", "DEV-1", "att-1"]);

			expect(mockReadTextFile).toHaveBeenCalledWith(
				"https://uploads.linear.app/report",
			);
			expect(consoleErrorSpy).toHaveBeenCalledWith("<h1>Report</h1>");
			expect(consoleErrorSpy).toHaveBeenCalledWith("\n");
		});

		it("reports a non-text attachment without writing binary data", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockListAttachments.mockResolvedValue([
				{
					id: "att-pdf",
					title: "report.pdf",
					url: "https://uploads.linear.app/report-pdf",
				},
			]);
			mockReadTextFile.mockResolvedValue({
				success: false,
				error:
					"Attachment is not text (application/pdf); use attachments download instead.",
			});

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, ["attachments", "read", "DEV-1", "att-pdf"]);

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining("use attachments download instead"),
			);
			expect(process.exit).toHaveBeenCalledWith(1);
		});
	});

	describe("attachments download", () => {
		it("uses a safe attachment title as the default output path", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockListAttachments.mockResolvedValue([
				{
					id: "att-pdf",
					title: "../../report.pdf",
					url: "https://uploads.linear.app/report-pdf",
				},
			]);
			mockDownloadFile.mockResolvedValue({
				success: true,
				filePath: "report.pdf",
			});

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"download",
				"DEV-1",
				"att-pdf",
				"--overwrite",
			]);

			expect(mockDownloadFile).toHaveBeenCalledWith(
				"https://uploads.linear.app/report-pdf",
				{ output: "report.pdf", overwrite: true },
			);
			expect(mockOutputSuccess).toHaveBeenCalledWith(
				expect.objectContaining({ filePath: "report.pdf" }),
			);
		});
	});

	describe("attachments create", () => {
		it("posts an inline image comment without updating issue prose or creating a Resource", async () => {
			const url = "https://uploads.linear.app/asset/screen(2).PNG";
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockUploadFile.mockResolvedValue({
				success: true,
				filename: "screen.PNG",
				assetUrl: url,
			});
			mockRawRequest.mockResolvedValue({
				commentCreate: { success: true, comment: { id: "comment-id" } },
			});
			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"create",
				"ISSUE-1",
				"--file",
				"screen.PNG",
				"--title",
				"Search [result]\nmobile",
			]);
			expect(mockRawRequest).toHaveBeenCalledTimes(1);
			expect(mockRawRequest).toHaveBeenCalledWith(
				expect.stringContaining("commentCreate"),
				{
					input: {
						issueId: "issue-uuid-1",
						body: "![Search \\[result\\] mobile](https://uploads.linear.app/asset/screen%282%29.PNG)",
					},
				},
			);
			expect(mockCreateAttachment).not.toHaveBeenCalled();
			expect(mockOutputSuccess).toHaveBeenCalledWith({
				placement: "inline",
				commentId: "comment-id",
				title: "Search [result]\nmobile",
				url,
			});
		});

		it("creates a traditional resource when --resource is passed for an image", async () => {
			const url = "https://uploads.linear.app/asset/screen.png";
			const resource = { id: "attachment-id", url, title: "screen.png" };
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockUploadFile.mockResolvedValue({
				success: true,
				filename: "screen.png",
				assetUrl: url,
			});
			mockCreateAttachment.mockResolvedValue(resource);
			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"create",
				"ISSUE-1",
				"--file",
				"screen.png",
				"--resource",
			]);
			expect(mockCreateAttachment).toHaveBeenCalledWith({
				issueId: "issue-uuid-1",
				url,
				title: "screen.png",
			});
			expect(mockRawRequest).not.toHaveBeenCalled();
			expect(mockOutputSuccess).toHaveBeenCalledWith(resource);
		});

		it("uploads file and creates attachment on issue", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockUploadFile.mockResolvedValue({
				success: true,
				assetUrl: "https://uploads.linear.app/file.pdf",
				filename: "test.pdf",
			});
			const attachmentResult = {
				id: "att-new",
				title: "test.pdf",
				url: "https://uploads.linear.app/file.pdf",
			};
			mockCreateAttachment.mockResolvedValue(attachmentResult);

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"create",
				"ISSUE-1",
				"--file",
				"test.pdf",
			]);

			expect(mockResolveIssueId).toHaveBeenCalledWith("ISSUE-1");
			expect(mockUploadFile).toHaveBeenCalledWith("test.pdf");
			expect(mockCreateAttachment).toHaveBeenCalledWith({
				issueId: "issue-uuid-1",
				url: "https://uploads.linear.app/file.pdf",
				title: "test.pdf",
			});
			expect(mockOutputSuccess).toHaveBeenCalledWith(attachmentResult);
		});

		it("uses custom title when --title is provided", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockUploadFile.mockResolvedValue({
				success: true,
				assetUrl: "https://uploads.linear.app/file.pdf",
				filename: "test.pdf",
			});
			mockCreateAttachment.mockResolvedValue({ id: "att-new" });

			const program = createTestProgram();
			setupAttachmentsCommands(program);
			await runCommand(program, [
				"attachments",
				"create",
				"ISSUE-1",
				"--file",
				"test.pdf",
				"--title",
				"My Custom Title",
			]);

			expect(mockCreateAttachment).toHaveBeenCalledWith(
				expect.objectContaining({ title: "My Custom Title" }),
			);
		});

		it("errors when file upload fails", async () => {
			mockResolveIssueId.mockResolvedValue("issue-uuid-1");
			mockUploadFile.mockResolvedValue({
				success: false,
				error: "File not found",
			});

			const program = createTestProgram();
			setupAttachmentsCommands(program);

			await runCommand(program, [
				"attachments",
				"create",
				"ISSUE-1",
				"--file",
				"missing.pdf",
			]);

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining("File not found"),
			);
			expect(process.exit).toHaveBeenCalledWith(1);
		});
	});
});
