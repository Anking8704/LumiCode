import { describe, expect, it } from "vite-plus/test";

import { classifyPastedContent } from "./pasteActions.ts";

describe("classifyPastedContent", () => {
  describe("images", () => {
    it("classifies images without text or with a very short caption", () => {
      expect(classifyPastedContent({ imageCount: 1 })).toEqual({
        kind: "image",
        summary: "1 image",
      });
      expect(classifyPastedContent({ imageCount: 3, text: "看下这个报错" })).toEqual({
        kind: "image",
        summary: "3 images",
      });
    });

    it("does not classify images accompanied by long text", () => {
      expect(
        classifyPastedContent({
          imageCount: 1,
          text: "Here is a long explanation about what I want to change in the header layout next.",
        }),
      ).toBeNull();
    });
  });

  describe("diffs", () => {
    it("classifies git unified diffs", () => {
      const diff = [
        "diff --git a/src/app.ts b/src/app.ts",
        "index 1234567..89abcde 100644",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -1,3 +1,4 @@",
        " const x = 1;",
        "-const y = 2;",
        "+const y = 3;",
        "+const z = 4;",
      ].join("\n");
      expect(classifyPastedContent({ text: diff })).toEqual({
        kind: "diff",
        summary: "9 lines",
      });
    });

    it("classifies bare hunks with added and removed lines", () => {
      const hunk = "@@ -1,2 +1,2 @@\n-const old = 1;\n+const next = 1;";
      expect(classifyPastedContent({ text: hunk })).toEqual({
        kind: "diff",
        summary: "3 lines",
      });
    });

    it("classifies --- a/ and +++ b/ headers", () => {
      const patch = "--- a/README.md\n+++ b/README.md";
      expect(classifyPastedContent({ text: patch })?.kind).toBe("diff");
    });
  });

  describe("errors", () => {
    it.each([
      [
        "JS stack trace",
        "TypeError: Cannot read properties of undefined (reading 'id')\n    at onClick (/app/src/App.tsx:42:9)",
      ],
      [
        "TypeScript diagnostic",
        "src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      ],
      [
        "Python traceback",
        'Traceback (most recent call last):\n  File "main.py", line 3, in <module>\n    raise ValueError("boom")',
      ],
      ["Rust compiler error", "error[E0382]: borrow of moved value: `value`"],
      ["command exit code", "Command exited with code 127"],
      ["Go panic", "panic: runtime error: index out of range [5] with length 3"],
      ["unhandled rejection", "UnhandledPromiseRejection: load failed"],
      ["Java exception", 'Exception in thread "main" java.lang.NullPointerException'],
      ["Node error code", "Error: Cannot find module 'foo'\n  code: 'ERR_MODULE_NOT_FOUND'"],
    ])("classifies %s", (_name, text) => {
      expect(classifyPastedContent({ text })?.kind).toBe("error");
    });
  });

  describe("urls", () => {
    it("classifies a standalone GitHub pull request URL", () => {
      expect(classifyPastedContent({ text: "  https://github.com/acme/app/pull/123  " })).toEqual({
        kind: "url",
        summary: "github.com",
        isGitHubPrOrIssue: true,
      });
    });

    it("classifies a standalone GitHub issue URL", () => {
      expect(classifyPastedContent({ text: "https://github.com/acme/app/issues/45" })).toEqual({
        kind: "url",
        summary: "github.com",
        isGitHubPrOrIssue: true,
      });
    });

    it("classifies other standalone URLs without the GitHub flag", () => {
      expect(
        classifyPastedContent({ text: "https://developer.mozilla.org/en-US/docs/Web" }),
      ).toEqual({
        kind: "url",
        summary: "developer.mozilla.org",
        isGitHubPrOrIssue: false,
      });
      expect(classifyPastedContent({ text: "https://github.com/acme/app" })).toEqual({
        kind: "url",
        summary: "github.com",
        isGitHubPrOrIssue: false,
      });
    });

    it("rejects an invalid standalone URL", () => {
      expect(classifyPastedContent({ text: "https://" })).toBeNull();
    });
  });

  describe("json", () => {
    it("classifies long pretty-printed objects and arrays", () => {
      const objectJson = JSON.stringify(
        { name: "app", version: "1.0.0", scripts: { test: "vitest" } },
        null,
        2,
      );
      expect(classifyPastedContent({ text: objectJson })).toEqual({
        kind: "json",
        summary: `${objectJson.split("\n").length} lines`,
      });

      const arrayJson = JSON.stringify(
        [
          { id: 1, title: "first item" },
          { id: 2, title: "second item" },
        ],
        null,
        2,
      );
      expect(classifyPastedContent({ text: arrayJson })?.kind).toBe("json");
    });

    it("rejects short, mismatched, or invalid JSON", () => {
      expect(classifyPastedContent({ text: '{"a":1}' })).toBeNull();
      expect(classifyPastedContent({ text: '{"a":1]' })).toBeNull();
      expect(
        classifyPastedContent({ text: '{"this looks like json but has a bare word: true}' }),
      ).toBeNull();
    });
  });

  describe("ordinary input returns null", () => {
    it.each([
      ["empty input", {}],
      ["whitespace only", { text: "   \n  " }],
      ["single word", { text: "hello" }],
      ["short greeting", { text: "你好" }],
      ["Chinese chat sentence", { text: "你好，帮我看看这段代码为什么不能运行" }],
      ["English question", { text: "Can you refactor this function?" }],
      [
        "plain JavaScript snippet",
        { text: "function add(a, b) {\n  return a + b;\n}\nconsole.log(add(1, 2));" },
      ],
      [
        "plain JSON-like assignment code",
        { text: 'const config = { name: "app", version: "1.0.0", debug: true };' },
      ],
      [
        "sentence with an inline link",
        { text: "Take a look at https://example.com/docs for background." },
      ],
      [
        "sentence mentioning Error mid-line",
        { text: "I think the Error: label in the UI is fine as is." },
      ],
      [
        "sentence mentioning diff --git inline",
        { text: "The diff --git header is something git prints for patches." },
      ],
      ["code creating an Error object", { text: 'console.log(new Error("not a paste error"));' }],
    ])("returns null for %s", (_name, input) => {
      expect(classifyPastedContent(input)).toBeNull();
    });
  });
});
