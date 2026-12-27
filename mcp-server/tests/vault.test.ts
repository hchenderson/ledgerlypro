import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";

import { memoryStore, SignInVault, type SealedStore } from "../src/auth/signin-vault";

const key = randomBytes(32).toString("base64");
function spyStore() {
  const seen: [string, string][] = [];
  const inner = memoryStore();
  return { seen, store: { ...inner, write: async (place, sealed) => { seen.push([place, sealed]); await inner.write(place, sealed); } } satisfies SealedStore };
}

it("stores nothing readable and gives each person only their own sign-in", async () => {
  const { seen, store } = spyStore();
  const vault = new SignInVault(store, key);
  await vault.save("alice", "alice-refresh-token");
  await vault.save("bob", "bob-refresh-token");
  expect(JSON.stringify(seen) + seen.map(([, sealed]) => Buffer.from(sealed, "base64").toString("latin1"))).not.toMatch(/alice|bob|refresh/);
  expect(await vault.load("alice")).toMatchObject({ refreshToken: "alice-refresh-token" });
  // Alice's record put in Bob's place does not open.
  await store.write(seen[1][0], seen[0][1]);
  expect(await vault.load("bob")).toBeNull();
  await vault.remove("alice");
  expect(await vault.load("alice")).toBeNull();
});

it("refuses changed records, another key, old sign-ins and short keys", async () => {
  const { seen, store } = spyStore();
  let now = Date.now();
  const vault = new SignInVault(store, key, () => now);
  await vault.save("alice", "token");
  expect(await new SignInVault(store, randomBytes(32).toString("base64")).load("alice")).toBeNull();
  now += 91 * 86_400_000;
  expect(await vault.load("alice")).toBeNull();
  now = Date.now();
  const bytes = Buffer.from(seen[0][1], "base64");
  bytes[14] ^= 1;
  await store.write(seen[0][0], bytes.toString("base64"));
  expect(await vault.load("alice")).toBeNull();
  await store.write(seen[0][0], "AA==");
  expect(await vault.load("alice")).toBeNull();
  expect(() => new SignInVault(store, "c2hvcnQ=")).toThrow();
});
