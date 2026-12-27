import { FirebaseTokenVerifier } from "./auth/firebase-tokens";
import { LocalTokenStore } from "./auth/local-tokens";
import { OAuthTokenVerifier } from "./auth/oauth-tokens";
import type { AccessVerifier } from "./auth/principal";
import type { Config } from "./config";
import { LedgerProvider, type DocumentSource } from "./data/reader";
import { buildSyntheticUsers } from "./data/synthetic";
import { SyntheticSource } from "./data/synthetic-source";
import { todayLedgerDate } from "@/lib/ledger-date";

/** Builds what the settings ask for. Firebase is loaded only when it is used. */
export async function buildRuntime(config: Config): Promise<{ ledgers: LedgerProvider; verifier: AccessVerifier }> {
  const needsFirebase = config.dataSource !== "synthetic" || config.authMode !== "local";
  const app = needsFirebase
    ? await import("firebase-admin/app").then(({ getApps, initializeApp }) => getApps()[0] ?? initializeApp({ projectId: config.projectId }))
    : undefined;

  let source: DocumentSource;
  if (config.dataSource === "synthetic") {
    const syntheticDay = () => config.syntheticToday ?? todayLedgerDate(new Date(), "America/New_York");
    source = new SyntheticSource(() => syntheticDay(), buildSyntheticUsers);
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
