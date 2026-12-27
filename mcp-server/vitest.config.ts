import path from "node:path";
import { defineConfig } from "vitest/config";

const resolve = {
  alias: { "@": path.resolve(import.meta.dirname, "../src") },
  dedupe: ["date-fns"],
};

export default defineConfig({
  test: {
    projects: [
      { resolve, test: { name: "unit", include: ["tests/*.test.ts"], environment: "node" } },
      { resolve, test: { name: "emulator", include: ["tests/emulator/*.test.ts"], environment: "node", testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
  },
});
