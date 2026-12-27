/** Return null for keys owned by the browser or the focused control. */
export function listNavigationIndex(key: string, index: number, count: number) {
  if (!count) return null;
  switch (key) {
    case "ArrowUp":
      return Math.max(0, index - 1);
    case "ArrowDown":
      return Math.min(count - 1, index + 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
