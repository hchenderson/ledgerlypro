import { HostedSessions } from "./auth/hosted-sessions";
import { LedgerlySession } from "./auth/ledgerly-session";
import { FirebaseTokenVerifier } from "./auth/firebase-tokens";
import { LocalTokenStore } from "./auth/local-tokens";
import { OAuthTokenVerifier } from "./auth/oauth-tokens";
import type { AccessVerifier } from "./auth/principal";
import { separateDatabase, SignInVault, type SealedStore } from "./auth/signin-vault";
import type { Config } from "./config";
import { LedgerProvider, type DocumentSource } from "./data/reader";
import { SignedInSource } from "./data/signed-in-source";
import { buildSyntheticUsers, DEMO_OWNER } from "./data/synthetic";
import { SyntheticSource } from "./data/synthetic-source";
import { todayLedgerDate } from "@/lib/ledger-date";

/**
 * Builds what the settings ask for. Real books are always read as the signed-in person,
 * so Ledgerly's own rules apply. The Admin SDK touches books only in the emulator.
 */
export async function buildRuntime(config: Config, options: { store?: SealedStore; tokenHost?: string; firestoreHost?: string } = {}): Promise<{ ledgers: LedgerProvider; verifier: AccessVerifier; vault: SignInVault | null }> {
  const admin = () => import("firebase-admin/app").then(({ getApps, initializeApp }) => getApps()[0] ?? initializeApp({ projectId: config.projectId }));
  const hosted = config.authMode === "oauth";

  let vault: SignInVault | null = null;
  if (hosted && config.dataSource === "live") {
    const store = options.store
      ?? separateDatabase((await import("firebase-admin/firestore")).getFirestore(await admin(), config.hostedSignIn!.database!));
    vault = new SignInVault(store, config.hostedSignIn!.key!);
  }

  let source: DocumentSource;
  if (config.dataSource === "synthetic") {
    const books = new SyntheticSource(() => config.syntheticToday ?? todayLedgerDate(new Date(), "America/New_York"), buildSyntheticUsers);
    // On a hosted test server, everyone who signs in sees the same made-up books.
    source = hosted ? {
      kind: "synthetic", collection: (_uid, name, limit) => books.collection(DEMO_OWNER, name, limit), reportingTimeZone: () => books.reportingTimeZone(DEMO_OWNER),
    } : books;
  } else if (config.dataSource === "live") {
    const session = vault ? new HostedSessions(vault, config.hostedSignIn!.web.apiKey, options.tokenHost) : new LedgerlySession(config.stateDir, config.projectId!);
    source = new SignedInSource(session, config.projectId!, "live", options.firestoreHost);
  } else {
    const [{ getFirestore }, { FirestoreSource }] = await Promise.all([import("firebase-admin/firestore"), import("./data/firestore-source")]);
    source = new FirestoreSource(getFirestore(await admin()), "emulator");
  }

  const verifier: AccessVerifier = config.authMode === "local" ? new LocalTokenStore(config.stateDir)
    : config.authMode === "firebase" ? new FirebaseTokenVerifier((await import("firebase-admin/auth")).getAuth(await admin()))
      : new OAuthTokenVerifier({
        ...config.oauth!,
        // Disconnecting removes the saved sign-in, which refuses every AI app at once.
        userStatus: async (uid) => !vault || await vault.load(uid) ? { disabled: false, validAfter: 0 } : null,
      });

  return {
    ledgers: new LedgerProvider(source, {
      cacheSeconds: config.cacheSeconds, maxTransactions: config.maxTransactions, allowedUids: config.allowedUids,
    }),
    verifier,
    vault,
  };
}
