import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { identify, LedgerlySession } from "./auth/ledgerly-session";
import { LocalTokenStore } from "./auth/local-tokens";
import { SCOPES } from "./auth/scopes";
import { openSignIn, parseWebConfig } from "./auth/signin-server";
import { loadConfig, PACKAGE_ROOT } from "./config";
import { loadEnvFile } from "./env-file";

const TOKEN_DAYS = 90;
const LABEL = "signed-in client";

async function main() {
  loadEnvFile();
  const config = loadConfig();
  if (config.dataSource !== "live" || config.authMode !== "local" || !config.tokenFile) {
    throw new Error("Signing in is only for real books on this computer. See LOCAL_SETUP.md.");
  }
  const { stateDir, tokenFile, projectId } = config;
  const session = new LedgerlySession(stateDir, projectId!);
  const tokens = new LocalTokenStore(stateDir);
  const removeClientAccess = () => {
    for (const token of tokens.list()) if (token.label === LABEL && !token.revokedAt) tokens.revoke(token.id);
    fs.rmSync(tokenFile, { force: true });
  };

  if (process.argv[2] === "out") {
    removeClientAccess();
    console.log(session.clear() ? "Signed out. The saved sign-in was removed from this computer." : "Nobody was signed in.");
    return;
  }

  const settings = path.join(stateDir, "web-config.txt");
  if (!fs.existsSync(settings)) {
    throw new Error(`Ledgerly's public web settings are needed once. Run:\n  firebase apps:sdkconfig WEB --project ${projectId} --out "${settings}"`);
  }
  const web = parseWebConfig(fs.readFileSync(settings, "utf8"), projectId!);
  const { url, done } = await openSignIn({
    config: web,
    script: fs.readFileSync(path.join(PACKAGE_ROOT, "dist", "signin-page.js"), "utf8"),
    accept: async (refreshToken) => {
      const { uid, email, refreshToken: latest } = await identify(web, refreshToken);
      removeClientAccess();
      session.save({ uid, apiKey: web.apiKey, refreshToken: latest, signedInAt: new Date().toISOString() });
      const created = tokens.create({ uid, label: LABEL, scopes: SCOPES, days: TOKEN_DAYS });
      fs.writeFileSync(tokenFile, `${created.token}\n`, { mode: 0o600, flag: "wx" });
      return email;
    },
  });
  console.log(`Sign in on the page that opens. If it does not open, go to:\n  ${url}`);
  if (process.platform === "darwin") execFile("open", [url], () => undefined);
  console.log(`Connected as ${await done}. This lasts ${TOKEN_DAYS} days. To end it sooner: npm run signout`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
