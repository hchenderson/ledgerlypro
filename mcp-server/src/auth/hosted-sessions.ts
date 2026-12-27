import { exchange, type IdTokenSource } from "./ledgerly-session";
import { unauthenticated } from "./principal";
import type { SignInVault } from "./signin-vault";

/** Google is asked again this often, so a disabled user or changed password cuts access within minutes. */
const RECHECK_MS = 5 * 60_000;
const MAX_REMEMBERED = 500;

/** Many people's sign-ins on a hosted server. Each read uses only that person's own ID token. */
export class HostedSessions implements IdTokenSource {
  private readonly remembered = new Map<string, { refreshToken: string; result: Promise<string>; until: number }>();

  constructor(
    private readonly vault: SignInVault,
    private readonly apiKey: string,
    private readonly tokenHost = "https://securetoken.googleapis.com",
    private readonly now: () => number = Date.now,
  ) {}

  async idToken(uid: string): Promise<string> {
    const saved = await this.vault.load(uid);
    if (!saved) {
      this.remembered.delete(uid);
      throw unauthenticated();
    }
    const known = this.remembered.get(uid);
    if (known?.refreshToken === saved.refreshToken && known.until > this.now()) return known.result;
    const result = exchange(this.tokenHost, this.apiKey, saved.refreshToken).then((answer) => {
      if (answer.user_id !== uid) throw unauthenticated();
      return answer.id_token;
    });
    result.catch(() => { if (this.remembered.get(uid)?.result === result) this.remembered.delete(uid); });
    if (this.remembered.size >= MAX_REMEMBERED) this.remembered.delete(this.remembered.keys().next().value!);
    this.remembered.set(uid, { refreshToken: saved.refreshToken, result, until: this.now() + RECHECK_MS });
    return result;
  }
}
