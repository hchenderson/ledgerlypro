export const SCOPES = [
  "accounts:read",
  "transactions:read",
  "budgets:read",
  "categories:read",
  "reports:read",
  "recurring:read",
] as const;

export type Scope = (typeof SCOPES)[number];

export function isScope(value: unknown): value is Scope {
  return typeof value === "string" && (SCOPES as readonly string[]).includes(value);
}
