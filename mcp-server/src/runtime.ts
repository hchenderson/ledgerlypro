import { LedgerlySession } from "./auth/ledgerly-session";
import { FirebaseTokenVerifier } from "./auth/firebase-tokens";
import { LocalTokenStore } from "./auth/local-tokens";
import { OAuthTokenVerifier } from "./auth/oauth-tokens";
import type { AccessVerifier } from "./auth/principal";
import type { Config } from "./config";
import { LedgerProvider, type DocumentSource } from "./data/reader";
import { buildSyntheticUsers } from "./data/synthetic";
import { SignedInSource } from "./data/signed-in-source";
import { SyntheticSource } from "./data/synthetic-source";
import { todayLedgerDate } from "@/lib/ledger-date";

/** Builds what the settings ask for. Firebase is loaded only when it is used. */
export async function buildRuntime(config: Config): Promise<{ ledgers: LedgerProvider; verifier: AccessVerifier }> {
  // Real books on this computer are read as the signed-in person, never with the Admin SDK.
  const signedIn = config.dataSource === "live" && config.authMode === "local";
  const needsFirebase = !signedIn && (config.dataSource !== "synthetic" || config.authMode !== "local");
  const app = needsFirebase
    ? await import("firebase-admin/app").then(({ getApps, initializeApp }) => getApps()[0] ?? initializeApp({ projectId: config.projectId }))
    : undefined;

  let source: DocumentSource;
  if (config.dataSource === "synthetic") {
    const syntheticDay = () => config.syntheticToday ?? todayLedgerDate(new Date(), "America/New_York");
    source = new SyntheticSource(() => syntheticDay(), buildSyntheticUsers);
  } else if (signedIn) {
    source = new SignedInSource(new LedgerlySession(config.stateDir, config.projectId!), config.projectId!);
  } else {
    const [{ getFirestore }, { FirestoreSource }] = await Promise.all([import("firebase-admin/firestore"), import("./data/firestore-source")]);
    source = new FirestoreSource(getFirestore(app!), config.dataSource);
  }

  const auth = config.authMode === "local" ? undefined : (await import("firebase-admin/auth")).getAuth(app!);
  const verifier: AccessVerifier = config.authMode === "local" ? new LocalTokenStore(config.stateDir)
    : config.authMode === "firebase" ? new FirebaseTokenVerifier(auth!)
      : new OAuthTokenVerifier({
        ...config.oauth!,
        userStatus: async (uid) => {
          const user = await auth!.getUser(uid).catch(() => null);
          if (!user || user.customClaims?.ledgerlyRole === "budget_viewer") return null;
          return { disabled: user.disabled, validAfter: user.tokensValidAfterTime ? Date.parse(user.tokensValidAfterTime) : 0 };
        },
      });

  return {
    ledgers: new LedgerProvider(source, {
      cacheSeconds: config.cacheSeconds, maxTransactions: config.maxTransactions, allowedUids: config.allowedUids,
    }),
    verifier,
  };
}
