/**
 * Names and descriptions come from banks and people, so they are treated as data.
 * Control, zero-width and direction-changing characters can hide text from a
 * person while an AI client still reads it.
 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu;

export function cleanText(value: unknown, maximum = 160): string {
  if (typeof value !== "string") return "";
  const text = value.replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}
