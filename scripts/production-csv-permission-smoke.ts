import { randomBytes } from "node:crypto";

import { initializeApp as initializeClientApp } from "firebase/app";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  doc,
  getDoc,
  getFirestore,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { getApps, initializeApp as initializeAdminApp } from "firebase-admin/app";

type SmokeResult = {
  projectId: string;
  appId: string;
  appCheckUsed: false;
  manualWrite: "passed" | "failed";
  importBatches: Array<{
    size: number;
    status: "passed" | "failed";
    errorCode?: string;
  }>;
  cleaned: boolean;
};

const webConfig = JSON.parse(
  process.env.LEDGERLY_SMOKE_FIREBASE_CONFIG ?? "{}",
) as {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
};

if (!webConfig.apiKey || !webConfig.authDomain || !webConfig.projectId || !webConfig.appId) {
  throw new Error("A complete Firebase Web config is required for the smoke test.");
}
const projectId = webConfig.projectId;
const appId = webConfig.appId;

const adminApp = getApps().length
  ? getApps()[0]
  : initializeAdminApp({ projectId: webConfig.projectId });
const adminAuth = getAdminAuth(adminApp);
const adminDb = getAdminFirestore(adminApp);
const email = `codex-csv-smoke-${Date.now()}@ledgerly.test`;
const password = `${randomBytes(24).toString("base64url")}Aa1!`;
const clientApp = initializeClientApp(webConfig, `csv-smoke-${Date.now()}`);
const clientAuth = getAuth(clientApp);
const clientDb = getFirestore(clientApp);

const csvTransaction = (id: string) => ({
  id,
  date: "2026-02-03",
  ledgerDate: "2026-02-03",
  description: `CSV smoke row ${id}`,
  amount: 12.34,
  amountMinor: 1234,
  currency: "USD" as const,
  type: "expense" as const,
  category: "Groceries",
  categoryId: "groceries",
  accountId: "checking",
});

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error && "code" in error
    ? String(error.code)
    : undefined;
}

let uid = "";
const createdTransactionPaths: string[] = [];
let cleaned = false;
let result!: SmokeResult;

async function main() {
  try {
    const created = await adminAuth.createUser({
      email,
      password,
      emailVerified: true,
      displayName: "Ledgerly CSV smoke account",
    });
    uid = created.uid;

    const user = adminDb.collection("users").doc(uid);
    await Promise.all([
      user.collection("accounts").doc("checking").set({
      id: "checking",
      name: "Synthetic checking",
      type: "checking",
      classification: "asset",
      openingBalance: 100,
      openingBalanceMinor: 10000,
      currency: "USD",
      role: "operating",
      isDefault: true,
      isArchived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      legacyInstitutionCode: "smoke-only",
      }),
      user.collection("categories").doc("groceries").set({
      id: "groceries",
      name: "Groceries",
      type: "expense",
      subCategories: [],
      legacyCategoryColor: "smoke-only",
      }),
      user.collection("settings").doc("main").set({
      onboardingComplete: true,
      legacySettingsVersion: 2,
      }),
    ]);

    await signInWithEmailAndPassword(clientAuth, email, password);
    result = {
      projectId,
      appId,
      appCheckUsed: false,
      manualWrite: "failed",
      importBatches: [],
      cleaned: false,
    };

    const manualPath = `users/${uid}/transactions/smoke-manual`;
    createdTransactionPaths.push(manualPath);
    try {
      await setDoc(doc(clientDb, manualPath), {
        ...csvTransaction("smoke-manual"),
        source: "actual",
        allocations: [],
        envelopeId: null,
      });
      result.manualWrite = "passed";
    } catch (error) {
      result.manualWrite = "failed";
      result.importBatches.push({
        size: 0,
        status: "failed",
        errorCode: errorCode(error),
      });
    }

    for (const size of [1, 2, 10, 20, 50, 100, 225, 500]) {
      const batch = writeBatch(clientDb);
      for (let index = 0; index < size; index += 1) {
        const id = `smoke-import-${size}-${index}`;
        const path = `users/${uid}/transactions/${id}`;
        createdTransactionPaths.push(path);
        batch.set(doc(clientDb, path), csvTransaction(id));
      }
      try {
        await batch.commit();
        result.importBatches.push({ size, status: "passed" });
      } catch (error) {
        result.importBatches.push({
          size,
          status: "failed",
          errorCode: errorCode(error),
        });
        break;
      }
    }

    if (result.importBatches.every((batch) => batch.status === "passed")) {
      const firstImported = await getDoc(
        doc(clientDb, `users/${uid}/transactions/smoke-import-1-0`),
      );
      if (!firstImported.exists()) {
        throw new Error("The first synthetic import write was not readable after acknowledgement.");
      }
    }

    await signOut(clientAuth);
  } finally {
    if (uid) {
      for (let offset = 0; offset < createdTransactionPaths.length; offset += 400) {
        const cleanupBatch = adminDb.batch();
        for (const path of createdTransactionPaths.slice(offset, offset + 400)) {
          cleanupBatch.delete(adminDb.doc(path));
        }
        await cleanupBatch.commit();
      }
      await adminAuth.deleteUser(uid);
      cleaned = true;
    }
    if (!cleaned) {
      console.error("Smoke account cleanup did not complete.");
    }
    if (result) {
      result.cleaned = cleaned;
      console.log(JSON.stringify(result, null, 2));
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
