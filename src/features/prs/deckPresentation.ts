export const optionID = (key: string) =>
  `pr-option-${key.replace(/[^A-Za-z0-9_-]+/g, "-")}`;
