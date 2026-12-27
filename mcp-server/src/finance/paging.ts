import { createHash } from "node:crypto";

import { ToolError } from "../errors";

/**
 * Pages through a list that is already sorted. The cursor remembers the last row
 * by its ID and the question it belongs to, so it cannot be reused for another one.
 */
export function page<T extends { id: string }>(rows: T[], limit: number, cursor: string | undefined, question: unknown) {
  const key = createHash("sha256").update(JSON.stringify(question)).digest("hex").slice(0, 12);
  let start = 0;
  if (cursor) {
    let after: unknown;
    try {
      const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { k?: unknown; a?: unknown };
      if (decoded.k !== key) throw new Error("other question");
      after = decoded.a;
    } catch {
      throw new ToolError("INVALID_INPUT", "That cursor does not belong to this request. Repeat the same filters, or start again without a cursor.");
    }
    const position = rows.findIndex((row) => row.id === after);
    if (position < 0) throw new ToolError("INVALID_INPUT", "The records changed since that page. Start again without a cursor.");
    start = position + 1;
  }
  const items = rows.slice(start, start + limit);
  const more = start + limit < rows.length;
  return {
    items,
    paging: {
      total_matching: rows.length,
      returned: items.length,
      next_cursor: more ? Buffer.from(JSON.stringify({ k: key, a: items.at(-1)!.id })).toString("base64url") : null,
    },
  };
}
