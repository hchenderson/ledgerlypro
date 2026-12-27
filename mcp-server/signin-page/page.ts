import { initializeApp } from "firebase/app";
import {
  browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithEmailAndPassword, signInWithPopup, signOut, type UserCredential,
} from "firebase/auth";

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = initializeApp(JSON.parse(find("settings").dataset.config!));
// Nothing is kept in the browser. Closing the page forgets the sign-in there.
const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
const status = (text: string) => { find("status").textContent = text; };

const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "That email and password do not match.",
  "auth/wrong-password": "That email and password do not match.",
  "auth/user-not-found": "That email and password do not match.",
  "auth/popup-blocked": "The browser blocked the Google window. Allow pop-ups for this page, then try again.",
  "auth/popup-closed-by-user": "The Google window was closed before you finished.",
  "auth/too-many-requests": "Too many tries. Wait a few minutes, then try again.",
};

async function finish(signIn: () => Promise<UserCredential>) {
  const controls = document.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input");
  status("Signing in…");
  try {
    const pending = signIn();
    controls.forEach((control) => { control.disabled = true; });
    const { user } = await pending;
    if (!user.emailVerified) throw new Error("Verify this email in Ledgerly first, then try again.");
    const response = await fetch(find("settings").dataset.action!, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: user.refreshToken }) });
    const answer = await response.json() as { message?: string; redirect?: string; error?: string };
    if (!response.ok) throw new Error(answer.error ?? "The sign-in could not be saved.");
    find("signin").remove();
    status(answer.redirect ? "Signed in. Returning to your AI app…" : answer.message ?? "Done. You can close this page.");
    if (answer.redirect) location.assign(answer.redirect);
  } catch (error) {
    await signOut(auth).catch(() => undefined);
    const code = (error as { code?: string }).code;
    status(code ? MESSAGES[code] ?? `Sign-in failed (${code}).` : (error as Error).message);
    controls.forEach((control) => { control.disabled = false; });
  }
}

find("google").addEventListener("click", () => {
  const provider = new GoogleAuthProvider();
  // Always ask which account, because the books may be under another one.
  provider.setCustomParameters({ prompt: "select_account" });
  void finish(() => signInWithPopup(auth, provider));
});
find<HTMLFormElement>("password").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget as HTMLFormElement);
  void finish(() => signInWithEmailAndPassword(auth, String(form.get("email")), String(form.get("password"))));
});
