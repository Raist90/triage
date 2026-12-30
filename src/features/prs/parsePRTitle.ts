const COMMIT_TYPE: Record<string, true> = {
  build: true,
  chore: true,
  ci: true,
  docs: true,
  feat: true,
  fix: true,
  perf: true,
  refactor: true,
  revert: true,
  style: true,
  test: true,
  tests: true,
};

export function parsePRTitle(title: string) {
  const match = /^(([A-Za-z][A-Za-z0-9-]*)(?:\([^)]*\))?!?):\s+(.+)$/.exec(
    title,
  );
  const conventional = match && COMMIT_TYPE[match[2].toLowerCase()] === true;
  const subject = conventional ? match[3].trim() : title;
  return {
    subject: subject.charAt(0).toUpperCase() + subject.slice(1),
    prefix: conventional ? match[1] : undefined,
  };
}
