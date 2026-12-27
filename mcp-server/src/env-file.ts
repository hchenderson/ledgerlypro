import fs from "node:fs";
import path from "node:path";

import { PACKAGE_ROOT } from "./config";

/** Reads LEDGERLY_ENV_FILE, or .env.local if there is one. Settings already in the environment win. */
export function loadEnvFile() {
  const named = process.env.LEDGERLY_ENV_FILE;
  const file = path.resolve(PACKAGE_ROOT, named || ".env.local");
  // A named file must exist. Going on without it could quietly answer from the wrong books.
  if (named || fs.existsSync(file)) process.loadEnvFile(file);
}
