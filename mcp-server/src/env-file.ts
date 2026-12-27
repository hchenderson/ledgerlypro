import fs from "node:fs";
import path from "node:path";

import { PACKAGE_ROOT } from "./config";

/** Reads .env.local if there is one. Settings already in the environment win. */
export function loadEnvFile() {
  const file = path.join(PACKAGE_ROOT, ".env.local");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
