import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { decodeJwt } from "jose";

import { exchange, LedgerlySession } from "./auth/ledgerly-session";
import { LocalTokenStore } from "./auth/local-tokens";
import { assertUid } from "./auth/principal";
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
      // Google says who this is. Nothing the page claims is trusted.
      const answer = await exchange("https://securetoken.googleapis.com", web.apiKey, refreshToken);
      const claims = decodeJwt(answer.id_token);
      if (claims.aud !== projectId || claims.sub !== answer.user_id) throw new Error("That sign-in is for a different app.");
      if (claims.ledgerlyRole === "budget_viewer") throw new Error("Budget Portal viewers cannot connect AI apps.");
      const uid = assertUid(answer.user_id);
      removeClientAccess();
      session.save({ uid, apiKey: web.apiKey, refreshToken: answer.refresh_token, signedInAt: new Date().toISOString() });
      const created = tokens.create({ uid, label: LABEL, scopes: SCOPES, days: TOKEN_DAYS });
      fs.writeFileSync(tokenFile, `${created.token}\n`, { mode: 0o600, flag: "wx" });
      return typeof claims.email === "string" ? claims.email : "your Ledgerly account";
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
