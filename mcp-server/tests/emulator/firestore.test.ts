import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FirebaseTokenVerifier } from "../../src/auth/firebase-tokens";
import { LedgerlySession, sessionPath } from "../../src/auth/ledgerly-session";
import { SCOPES } from "../../src/auth/scopes";
import { FirestoreSource } from "../../src/data/firestore-source";
import { READABLE, type ReadableCollection } from "../../src/data/reader";
import { SignedInSource } from "../../src/data/signed-in-source";
import { DEMO_OTHER, DEMO_OWNER, OTHER_MARKER } from "../../src/data/synthetic";
import { ToolError } from "../../src/errors";
import { TOOLS } from "../../src/tools";
import { connect, errorOf, principal, users } from "../helpers";

const PROJECT = "demo-ledgerly-mcp";
if (!process.env.FIRESTORE_EMULATOR_HOST?.startsWith("127.0.0.1:") || !process.env.FIREBASE_AUTH_EMULATOR_HOST?.startsWith("127.0.0.1:")) {
  throw new Error("These tests write records, so they run only with the local emulators. Use: npm run test:emulator");
}
const app = initializeApp({ projectId: PROJECT });
const db = getFirestore(app);
const auth = getAuth(app);
const source = new FirestoreSource(db, "emulator");
const password = randomBytes(16).toString("hex");
const inputFor = (name: string) => name === "get_transaction_details" ? { transaction_id: "supply-run-2026-08" } : name === "get_transactions" ? { limit: 100 } : {};

const signIn = async (email: string) => (await signInFully(email)).idToken;
async function signInFully(email: string) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return (await response.json()) as { idToken: string; refreshToken: string; localId: string };
}

async function everything() {
  const groups = await Promise.all(["accounts", "transactions", "categories", "budgets", "recurringTransactions", "recurringOccurrences", "plaidItems", "settings", "plaidSecrets"].map((name) => db.collectionGroup(name).get()));
  return groups.flatMap((group) => group.docs.map((doc) => `${doc.ref.path} ${doc.updateTime.toMillis()} ${JSON.stringify(doc.data())}`)).sort();
}

beforeAll(async () => {
  const writer = db.bulkWriter();
  for (const [uid, user] of Object.entries(users)) {
    void writer.set(db.doc(`users/${uid}/settings/main`), { reportingTimeZone: user.reportingTimeZone, privateNote: "SETTINGS-SECRET" });
    for (const [name, records] of Object.entries(user.collections)) {
      for (const { id, ...data } of records) void writer.set(db.doc(`users/${uid}/${name}/${id}`), { ...data, plaidAccessToken: "FIELD-SECRET" });
    }
    await auth.createUser({ uid, email: user.email, password });
    await auth.setCustomUserClaims(uid, { ledgerlyMcpScopes: [...SCOPES, "transactions:write"] });
  }
  void writer.set(db.doc("plaidSecrets/bank-1"), { accessToken: "TOP-SECRET" });
  await writer.close();
});

describe("Firestore emulator", () => {
  it("gives the same answers as the in-memory books, without secrets, and changes nothing", async () => {
    const before = await everything();
    expect(before.length).toBeGreaterThan(200);
    const [stored, memory] = await Promise.all([connect({ source }), connect()]);
    for (const { name } of TOOLS) {
      const { meta, ...answer } = await stored.call(name, inputFor(name));
      const { meta: _, ...expected } = await memory.call(name, inputFor(name));
      expect(answer, name).toEqual(expected);
      expect(meta).toMatchObject({ data_source: "emulator", reporting_time_zone: "America/New_York", warnings: [] });
      expect(JSON.stringify(answer)).not.toMatch(/SECRET|zebra/i);
    }
    expect(await everything()).toEqual(before);
  });

  it("asks only for the caller's own folder, the listed collections and the listed fields", async () => {
    const paths: string[] = [];
    const watch = (target: any, at: string): any => new Proxy(target, { get: (object, key) => {
      const value = object[key];
      if (typeof value !== "function") return value;
      if (key === "collection" || key === "doc") return (name: string) => { paths.push(`${at}${name}`); return watch(object[key](name), `${at}${name}/`); };
      return value.bind(object);
    } });
    // getAll needs the real reference, so only query reads go through the watcher here.
    const watched = new FirestoreSource(new Proxy(db, { get: (object: any, key) => key === "collection" ? watch(object, "").collection : typeof object[key] === "function" ? object[key].bind(object) : object[key] }), "emulator");
    const { raw } = await connect({ source: { kind: "emulator", collection: watched.collection.bind(watched), reportingTimeZone: source.reportingTimeZone.bind(source) } });
    for (const { name } of TOOLS) await raw(name, inputFor(name));
    const allowed = /^users(\/demo-owner(\/(accounts|transactions|categories|budgets|recurringTransactions|recurringOccurrences|plaidItems))?)?$/;
    expect(paths.length).toBeGreaterThan(20);
    expect(paths.filter((path) => !allowed.test(path))).toEqual([]);
    expect(Object.keys((await source.collection(DEMO_OWNER, "plaidItems", 5))[0]).sort()).toEqual(["id", "institutionName", "lastSuccessfulSync", "status"]);
  });

  it("returns an empty ledger for a person with no records", async () => {
    const { call } = await connect({ source, authenticate: async () => principal({ uid: "nobody" }) });
    expect((await call("get_transactions")).paging.total_matching).toBe(0);
    expect((await call("get_account_balances")).cash_on_hand.minor).toBe(0);
  });
});

/** Ledgerly's real security rules, not test ones. They match the live rules when this was written. */
async function useRules(content: string) {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
  });
  if (!response.ok) throw new Error(await response.text());
}

describe("signed in to Ledgerly, under Ledgerly's own rules", () => {
  const folders: string[] = [];
  const rules = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8");
  beforeAll(() => useRules(rules("../../../firestore.rules")));
  afterAll(async () => {
    await useRules(rules("../../emulator/deny-all.rules"));
    for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true });
  });

  async function signedIn(email: string) {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledgerly-signin-"));
    folders.push(stateDir);
    const session = new LedgerlySession(stateDir, PROJECT, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/securetoken.googleapis.com`);
    const { refreshToken, localId } = await signInFully(email);
    session.save({ uid: localId, apiKey: "emulator", refreshToken, signedInAt: new Date().toISOString() });
    return { stateDir, session, refreshToken, source: new SignedInSource(session, PROJECT, "emulator", `http://${process.env.FIRESTORE_EMULATOR_HOST}`) };
  }
  /** A stand-in for a broken server: it skips the server's own check and asks for anyone's records. */
  const careless = (session: LedgerlySession, uid: string) =>
    new SignedInSource({ idToken: () => session.idToken(uid) } as unknown as LedgerlySession, PROJECT, "emulator", `http://${process.env.FIRESTORE_EMULATOR_HOST}`);

  it("gives the same answers from every tool, without secrets, and changes nothing", async () => {
    const mine = await signedIn("owner@ledgerly.test");
    const before = await everything();
    const [stored, memory] = await Promise.all([connect({ source: mine.source }), connect()]);
    for (const { name } of TOOLS) {
      const { meta, ...answer } = await stored.call(name, inputFor(name));
      const { meta: _, ...expected } = await memory.call(name, inputFor(name));
      expect(answer, name).toEqual(expected);
      expect(meta).toMatchObject({ reporting_time_zone: "America/New_York", warnings: [] });
      expect(JSON.stringify(answer)).not.toMatch(/SECRET|zebra/i);
    }
    expect(await everything()).toEqual(before);
  });

  it("cannot read another person's books, even if this server's own check fails", async () => {
    const mine = await signedIn("owner@ledgerly.test");
    const { raw } = await connect({ source: mine.source, authenticate: async () => principal({ uid: DEMO_OTHER }) });
    expect(errorOf(await raw("get_accounts")).code).toBe("FORBIDDEN");
    const broken = careless(mine.session, DEMO_OWNER);
    expect((await broken.collection(DEMO_OWNER, "accounts", 5)).length).toBeGreaterThan(0);
    for (const name of Object.keys(READABLE) as ReadableCollection[]) {
      await expect(broken.collection(DEMO_OTHER, name, 5), name).rejects.toMatchObject({ message: "Ledgerly's security rules refused this read." });
    }
    await expect(broken.reportingTimeZone(DEMO_OTHER)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = await signedIn("other@ledgerly.test");
    expect(JSON.stringify(await other.source.collection(DEMO_OTHER, "accounts", 5))).toContain(OTHER_MARKER);
  });

  it("refuses Budget Portal viewers", async () => {
    await auth.createUser({ uid: "portal", email: "portal@ledgerly.test", password });
    await auth.setCustomUserClaims("portal", { ledgerlyRole: "budget_viewer" });
    const { source: viewer } = await signedIn("portal@ledgerly.test");
    await expect(viewer.collection("portal", "accounts", 5)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("stops at once after signing out, and keeps the sign-in private on disk", async () => {
    const mine = await signedIn("owner@ledgerly.test");
    expect(fs.statSync(sessionPath(mine.stateDir)).mode & 0o777).toBe(0o600);
    const { raw } = await connect({ source: mine.source });
    expect((await raw("get_accounts")).isError).toBeFalsy();
    expect(mine.session.clear()).toBe(true);
    expect(errorOf(await raw("get_accounts")).code).toBe("UNAUTHENTICATED");
  });

  it("asks for a new sign-in when the saved one is no longer good", async () => {
    const mine = await signedIn("owner@ledgerly.test");
    mine.session.save({ uid: DEMO_OWNER, apiKey: "emulator", refreshToken: "not-a-real-token", signedInAt: "" });
    await expect(mine.session.idToken(DEMO_OWNER)).rejects.toThrow(ToolError);
    // A saved sign-in that names the wrong person is refused when Google says who it is.
    mine.session.save({ uid: DEMO_OTHER, apiKey: "emulator", refreshToken: mine.refreshToken, signedInAt: "" });
    await expect(mine.session.idToken(DEMO_OTHER)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("Firebase sign-in", () => {
  const verifier = new FirebaseTokenVerifier(auth);

  it("takes the person and scopes from the verified token", async () => {
    const token = await signIn("other@ledgerly.test");
    expect(await verifier.verify(token)).toMatchObject({ uid: DEMO_OTHER, scopes: [...SCOPES] });
    const { call } = await connect({ source, now: () => new Date(), authenticate: () => verifier.verify(token) });
    const text = JSON.stringify(await call("get_accounts"));
    expect(text).toContain(OTHER_MARKER);
    expect(text).not.toContain("Operating Checking");
  });

  it("rejects junk, Budget Portal viewers, revoked sessions and disabled users", async () => {
    await expect(verifier.verify("junk")).rejects.toThrow(ToolError);
    await auth.createUser({ uid: "viewer", email: "viewer@ledgerly.test", password });
    await auth.setCustomUserClaims("viewer", { ledgerlyRole: "budget_viewer", ledgerlyMcpScopes: [...SCOPES] });
    await expect(verifier.verify(await signIn("viewer@ledgerly.test"))).rejects.toThrow(ToolError);

    const token = await signIn("owner@ledgerly.test");
    const { raw } = await connect({ source, now: () => new Date(), authenticate: () => verifier.verify(token) });
    expect((await raw("get_accounts")).isError).toBeFalsy();
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await auth.revokeRefreshTokens(DEMO_OWNER);
    expect(errorOf(await raw("get_accounts")).code).toBe("UNAUTHENTICATED");

    const other = await signIn("other@ledgerly.test");
    await auth.updateUser(DEMO_OTHER, { disabled: true });
    await expect(verifier.verify(other)).rejects.toThrow(ToolError);
  });
});
