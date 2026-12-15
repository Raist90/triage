import type { DiffHunk, DiffLine } from "../../../lib/types";

/**
 * Presentation-only classification of whole-line code comments. A `true` entry
 * means the line's code cell may be masked; the line itself, its numbers and
 * its text stay untouched so findings, comments and scroll height keep working.
 *
 * The span path does the real language work whenever Chroma highlighted the
 * file. The path fallback is a small, conservative table for files that arrived
 * without spans. It only masks lines that start with a comment marker, but it
 * still tracks a block that opens after code so the block body is masked.
 */

type CommentSyntax = {
  /** Line-comment markers, matched only at the start of a trimmed line. */
  line: string[];
  /** Block delimiters; an opener may appear after code on the same line. */
  block?: readonly [open: string, close: string];
};

const SLASH: CommentSyntax = { line: ["//"], block: ["/*", "*/"] };
const HASH: CommentSyntax = { line: ["#"] };
const DASH: CommentSyntax = { line: ["--"] };
const MARKUP: CommentSyntax = { line: [], block: ["<!--", "-->"] };
const CSS: CommentSyntax = { line: [], block: ["/*", "*/"] };

const SLASH_EXTENSIONS = new Set([
  "go",
  "js",
  "jsx",
  "ts",
  "tsx",
  "rs",
  "c",
  "h",
  "cc",
  "cpp",
  "cxx",
  "hpp",
  "hh",
  "cs",
  "java",
  "kt",
  "kts",
  "swift",
  "php",
  "proto",
  "scss",
  "less",
]);

const HASH_EXTENSIONS = new Set([
  "py",
  "rb",
  "sh",
  "bash",
  "zsh",
  "fish",
  "yml",
  "yaml",
  "toml",
  "mk",
  "just",
  "graphql",
  "gql",
  "tf",
  "tfvars",
]);

const DASH_EXTENSIONS = new Set(["sql", "lua", "hs", "lhs"]);

const MARKUP_EXTENSIONS = new Set([
  "html",
  "htm",
  "vue",
  "svelte",
  "md",
  "mdx",
  "xml",
  "svg",
  "astro",
]);

const CSS_EXTENSIONS = new Set(["css"]);

/** Maps a path to the fallback comment syntax, or null when it masks nothing. */
export function commentSyntax(path: string): CommentSyntax | null {
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (base === "dockerfile" || base === "makefile" || base === "justfile") {
    return HASH;
  }
  const dot = base.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = base.slice(dot + 1);
  if (SLASH_EXTENSIONS.has(extension)) return SLASH;
  if (HASH_EXTENSIONS.has(extension)) return HASH;
  if (DASH_EXTENSIONS.has(extension)) return DASH;
  if (MARKUP_EXTENSIONS.has(extension)) return MARKUP;
  if (CSS_EXTENSIONS.has(extension)) return CSS;
  return null;
}

function isDockerfile(path: string): boolean {
  return path.slice(path.lastIndexOf("/") + 1).toLowerCase() === "dockerfile";
}

/** Comments that are semantically directives; hiding them can mislead. */
function isDirective(path: string, line: DiffLine): boolean {
  const text = line.text.trim();
  const number = line.newNumber ?? line.oldNumber;
  if (number === 1 && text.startsWith("#!")) return true;
  if (text.startsWith("//go:build")) return true;
  if (text.startsWith("// +build")) return true;
  if (text.startsWith("//go:generate")) return true;
  // Python reads a coding cookie on the first two lines to decode the file.
  if (text.startsWith("#") && /coding[:=]/.test(text)) return true;
  if (isDockerfile(path)) {
    const lower = text.toLowerCase();
    if (lower.startsWith("# syntax=") || lower.startsWith("# escape=")) {
      return true;
    }
  }
  return false;
}

/** True when spans carry syntax kinds; emphasis-only spans carry none. */
function spansHaveSyntax(line: DiffLine): boolean {
  return line.spans?.some((span) => span.kind !== undefined) ?? false;
}

/** True when every non-blank highlighted span is a comment. */
function spansAreComment(line: DiffLine): boolean {
  const meaningful =
    line.spans?.filter((span) => span.text.trim() !== "") ?? [];
  if (meaningful.length === 0) return false;
  return meaningful.every((span) => span.kind === "comment");
}

function startsWithLineMarker(text: string, markers: string[]): boolean {
  return markers.some((marker) => text.startsWith(marker));
}

/**
 * Cuts the line at the first line-comment marker outside simple quoted strings,
 * so a `/*` inside a trailing `// note` cannot open a block. Fallback-only:
 * single, double and backtick quotes cover the languages in the table.
 */
function codeBeforeLineComment(text: string, markers: string[]): string {
  if (markers.length === 0) return text;
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (markers.some((marker) => text.startsWith(marker, index))) {
      return text.slice(0, index);
    }
  }
  return text;
}

/** Index of the first `needle` outside a quoted string, or -1. */
function indexOutsideQuotes(text: string, needle: string): number {
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (text.startsWith(needle, index)) return index;
  }
  return -1;
}

type TextClassification = {
  comment: boolean;
  /** Block delimiter still open after this line, or null. */
  open: string | null;
};

/** Classifies one line for the fallback path, carrying block state forward. */
function classifyText(
  text: string,
  syntax: CommentSyntax,
  blockClose: string | null,
): TextClassification {
  const trimmed = text.trim();
  if (trimmed === "") return { comment: false, open: blockClose };

  if (blockClose !== null) {
    const closeAt = trimmed.indexOf(blockClose);
    if (closeAt < 0) return { comment: true, open: blockClose };
    const rest = trimmed.slice(closeAt + blockClose.length).trim();
    return { comment: rest === "", open: null };
  }

  if (startsWithLineMarker(trimmed, syntax.line)) {
    return { comment: true, open: null };
  }

  if (syntax.block) {
    const [open, close] = syntax.block;
    const code = codeBeforeLineComment(trimmed, syntax.line);
    const openAt = indexOutsideQuotes(code, open);
    if (openAt >= 0) {
      const closeAt = trimmed.indexOf(close, openAt + open.length);
      const onlyCommentBefore = code.slice(0, openAt).trim() === "";
      if (closeAt < 0) return { comment: onlyCommentBefore, open: close };
      const rest = trimmed.slice(closeAt + close.length).trim();
      return { comment: onlyCommentBefore && rest === "", open: null };
    }
  }

  return { comment: false, open: null };
}

function maskHunk(path: string, hunk: DiffHunk, syntax: CommentSyntax | null) {
  let blockClose: string | null = null;
  return hunk.lines.map((line) => {
    // Advance block state on every line, not only fallback ones: a line without
    // spans inside a block must not see state frozen before the spans began.
    const text = syntax ? classifyText(line.text, syntax, blockClose) : null;
    if (text) blockClose = text.open;

    // Mask only comments the PR adds; context and deleted lines are not ours.
    if (line.kind !== "add") return false;

    let candidate: boolean;
    if (spansHaveSyntax(line)) {
      candidate = spansAreComment(line);
    } else {
      candidate = text?.comment ?? false;
    }
    if (!candidate) return false;
    return !isDirective(path, line);
  });
}

/** One boolean per hunk line: true when the line's code cell may be masked. */
export function buildCommentMask(path: string, hunks: DiffHunk[]): boolean[][] {
  const syntax = commentSyntax(path);
  return hunks.map((hunk) => maskHunk(path, hunk, syntax));
}
