import { describe, expect, test } from "bun:test";
import type { DiffHunk, DiffLine, DiffSpan } from "../../../lib/types";
import { makeHunk, makeLine } from "../../../test/fixtures";
import { buildCommentMask } from "./commentMask";

function line(
  text: string,
  extra: Partial<DiffLine> = {},
  spans?: DiffSpan[],
): DiffLine {
  return makeLine({ text, kind: "add", spans, ...extra });
}

function mask(path: string, lines: DiffLine[]): boolean[] {
  const hunks: DiffHunk[] = [makeHunk({ lines })];
  return buildCommentMask(path, hunks)[0];
}

function commentSpans(text: string): DiffSpan[] {
  return [{ text, kind: "comment" }];
}

describe("buildCommentMask", () => {
  test("masks a span-classified line comment", () => {
    expect(
      mask("src/a.ts", [
        line("// note", { newNumber: 1 }, commentSpans("// note")),
      ]),
    ).toEqual([true]);
  });

  test("keeps a URL string that contains a slash pair", () => {
    expect(
      mask("src/a.ts", [
        line('const url = "https://example.com";', { newNumber: 1 }, [
          { text: "const url = ", kind: "keyword" },
          { text: '"https://example.com"', kind: "string" },
          { text: ";" },
        ]),
      ]),
    ).toEqual([false]);
  });

  test("keeps a standalone string that looks like a comment", () => {
    expect(
      mask("src/a.ts", [
        line('"// looks like a comment"', { newNumber: 1 }, [
          { text: '"// looks like a comment"', kind: "string" },
        ]),
      ]),
    ).toEqual([false]);
  });

  test("masks one-line and multi-line block comments", () => {
    const text = ["/* one line */", "/*", " * text", " */", "code();"];
    expect(
      mask(
        "src/a.ts",
        text.map((value) => line(value)),
      ),
    ).toEqual([true, true, true, true, false]);
  });

  test("carries block state from an opener after code", () => {
    expect(
      mask("src/a.ts", [
        line("code(); /*"),
        line(" * body"),
        line(" */"),
        line("code();"),
      ]),
    ).toEqual([false, true, true, false]);
  });

  test("keeps a closed mid-line block from masking later code", () => {
    expect(
      mask("src/a.ts", [line("code(); /* note */ more();"), line("code();")]),
    ).toEqual([false, false]);
  });

  test("keeps a block opener inside a string from opening a block", () => {
    expect(
      mask("src/a.ts", [line('const marker = "/*";'), line("code();")]),
    ).toEqual([false, false]);
  });

  test("keeps a block opener inside a line comment from opening a block", () => {
    expect(mask("src/a.ts", [line("code(); // /*"), line("code();")])).toEqual([
      false,
      false,
    ]);
  });

  test("masks a hash comment without spans", () => {
    expect(mask("src/a.py", [line("# note")])).toEqual([true]);
  });

  test("keeps a Python encoding cookie", () => {
    expect(
      mask("src/a.py", [
        line("# -*- coding: utf-8 -*-", { newNumber: 1 }),
        line("# coding=latin-1", { newNumber: 2 }),
      ]),
    ).toEqual([false, false]);
  });

  test("keeps a shebang on the first line", () => {
    expect(
      mask("src/a.py", [line("#!/usr/bin/env python", { newNumber: 1 })]),
    ).toEqual([false]);
  });

  test("masks a dash comment", () => {
    expect(mask("query.sql", [line("-- note")])).toEqual([true]);
  });

  test("masks a whole-line markup comment but not an inline one", () => {
    expect(mask("index.html", [line("<!-- note -->")])).toEqual([true]);
    expect(mask("index.html", [line("<div><!-- note --></div>")])).toEqual([
      false,
    ]);
  });

  test("keeps a markdown heading", () => {
    expect(mask("README.md", [line("# Heading")])).toEqual([false]);
  });

  test("keeps Go build directives", () => {
    expect(
      mask("src/a.go", [
        line("//go:build linux"),
        line("// +build linux"),
        line("//go:generate go run ./gen"),
      ]),
    ).toEqual([false, false, false]);
  });

  test("keeps directives even when spans classify them as comments", () => {
    expect(
      mask("Dockerfile", [
        line(
          "# syntax=docker/dockerfile:1",
          { newNumber: 1 },
          commentSpans("# syntax=docker/dockerfile:1"),
        ),
        line("# escape=\\", { newNumber: 2 }, commentSpans("# escape=\\")),
      ]),
    ).toEqual([false, false]);
    expect(
      mask("src/a.go", [
        line(
          "//go:build linux",
          { newNumber: 1 },
          commentSpans("//go:build linux"),
        ),
        line(
          "// +build linux",
          { newNumber: 2 },
          commentSpans("// +build linux"),
        ),
        line(
          "//go:generate go run ./gen",
          { newNumber: 3 },
          commentSpans("//go:generate go run ./gen"),
        ),
      ]),
    ).toEqual([false, false, false]);
    expect(
      mask("src/a.py", [
        line(
          "#!/usr/bin/env python",
          { newNumber: 1 },
          commentSpans("#!/usr/bin/env python"),
        ),
        line(
          "# -*- coding: utf-8 -*-",
          { newNumber: 2 },
          commentSpans("# -*- coding: utf-8 -*-"),
        ),
      ]),
    ).toEqual([false, false]);
  });

  test("keeps a trailing comment on a code line", () => {
    expect(mask("src/a.ts", [line("const a = 1; // note")])).toEqual([false]);
  });

  test("keeps a blank line", () => {
    expect(mask("src/a.ts", [line("   ")])).toEqual([false]);
  });

  test("masks nothing for an unknown extension", () => {
    expect(mask("notes.xyz", [line("# note"), line("// note")])).toEqual([
      false,
      false,
    ]);
  });

  test("keeps block state across a span-classified opener", () => {
    expect(
      mask("src/a.ts", [
        line("/*", { newNumber: 1 }, commentSpans("/*")),
        line(" * body", { newNumber: 2 }),
        line(" */", { newNumber: 3 }),
        line("code();", { newNumber: 4 }),
      ]),
    ).toEqual([true, true, true, false]);
  });

  test("masks a block body whose span has emphasis only", () => {
    expect(
      mask("src/a.ts", [
        line("/*"),
        line(" * body", {}, [{ text: " * body", emph: true }]),
        line(" */"),
        line("code();"),
      ]),
    ).toEqual([true, true, true, false]);
  });

  test("falls back to markup classification for emphasis-only spans", () => {
    expect(
      mask("index.html", [
        line("<!-- note -->", {}, [
          { text: "<!-- ", emph: true },
          { text: "note" },
          { text: " -->" },
        ]),
      ]),
    ).toEqual([true]);
  });

  test("keeps a mid-line block closed by a close after a slash pair", () => {
    expect(mask("src/a.ts", [line("/* see // */"), line("code();")])).toEqual([
      true,
      false,
    ]);
  });

  test("masks only comments on added lines", () => {
    expect(
      mask("src/a.ts", [
        line(
          "// old context",
          { kind: "context" },
          commentSpans("// old context"),
        ),
        line("// removed", { kind: "del" }, commentSpans("// removed")),
        line("// added", { kind: "add" }, commentSpans("// added")),
      ]),
    ).toEqual([false, false, true]);
  });

  test("keeps block state from context lines without masking them", () => {
    expect(
      mask("src/a.ts", [
        line("/*", { kind: "context" }),
        line(" * added body", { kind: "add" }),
        line(" */", { kind: "context" }),
      ]),
    ).toEqual([false, true, false]);
  });

  test("resets block state between hunks", () => {
    const hunks: DiffHunk[] = [
      makeHunk({ lines: [line("/*")] }),
      makeHunk({ lines: [line("plain text")] }),
    ];
    expect(buildCommentMask("src/a.ts", hunks)).toEqual([[true], [false]]);
  });
});
