export type ToolErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "LEDGER_TOO_LARGE"
  | "DATA_UNAVAILABLE"
  | "INTERNAL";

/** A failure whose message is safe to show to the AI client. */
export class ToolError extends Error {
  override name = "ToolError";
  constructor(readonly code: ToolErrorCode, message: string) {
    super(message);
  }
}
