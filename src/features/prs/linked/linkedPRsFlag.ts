const key = "triage.linkedPRs";

export function readLinkedPRsFlag(): boolean {
  try {
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

export function writeLinkedPRsFlag(enabled: boolean): void {
  localStorage.setItem(key, String(enabled));
}
