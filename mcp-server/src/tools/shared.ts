import * as z from "zod/v4";

import type { Scope } from "../auth/scopes";
import type { ToolContext } from "../finance/context";

const id = z.string().min(1).max(200);
export const accountIds = z.array(id).min(1).max(50).optional().describe("Only these accounts. IDs come from get_accounts.");
export const categoryIds = z.array(id).min(1).max(50).optional().describe("Only these categories and everything under them. IDs come from get_categories.");
export const cursor = z.string().max(500).optional().describe("next_cursor from the previous page. Repeat the same filters with it.");
export const limit = (fallback: number, maximum: number) => z.number().int().min(1).max(maximum).default(fallback).describe(`Rows per page, up to ${maximum}.`);

export const pagingSchema = z.object({
  total_matching: z.number().int(),
  returned: z.number().int(),
  next_cursor: z.string().nullable(),
});
export const categoryRef = z.object({
  id: z.string().nullable(),
  path: z.string(),
  status: z.enum(["resolved", "uncategorized", "unresolved"]).describe("unresolved: the entry names a category that no longer exists."),
});

export const metaSchema = z.object({
  data_source: z.enum(["synthetic", "emulator", "live"]).describe("synthetic and emulator mean made-up test books, not real finances."),
  currency: z.literal("USD"),
  reporting_time_zone: z.string(),
  today: z.string(),
  read_at: z.string().describe("When the records were read from Ledgerly."),
  warnings: z.array(z.string()),
});

export interface ToolDefinition<I extends z.ZodRawShape = z.ZodRawShape, O extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  input: z.ZodObject<I, z.core.$strict>;
  output: z.ZodObject<O>;
  run(input: z.output<z.ZodObject<I>>, context: ToolContext): Promise<z.input<z.ZodObject<O>>>;
}

/** Keeps each tool's own types while the registry holds them in one list. */
export function defineTool<I extends z.ZodRawShape, O extends z.ZodRawShape>(
  tool: Omit<ToolDefinition<I, O>, "input" | "output"> & { input: I; output: O },
): ToolDefinition {
  return { ...tool, input: z.strictObject(tool.input), output: z.object(tool.output) } as unknown as ToolDefinition;
}
