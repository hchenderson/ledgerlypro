# Putting it online

Target: `https://mcp.ledgerly.business/mcp`. **Live at `https://mcp.ledgerly.business/mcp`.** Deployed with made-up books on 2026-12-26 and switched to real books on 2026-12-27, each with the owner's approval. Only the owner's account is allowed. A full sign-in through the real WorkOS worked with made-up books.

Checked on 2026-12-27, running as the server's own account: it can use the `ledgerly-mcp` database, and Google refuses it any read of the main one.

WorkOS is still in its Staging environment, which WorkOS says is for testing only. **Move to its Production environment before allowing anyone else.** That needs a card on file and new settings and key.

What exists in `ledgerly-pro`: Cloud Run service `ledgerly-mcp` (us-central1), service account `ledgerly-mcp` with one role limited to the database below, Artifact Registry repository `ledgerly-mcp`, Hosting site `ledgerly-mcp` (<https://ledgerly-mcp.web.app>), the closed Firestore database `ledgerly-mcp` (rules in `deploy/signin-database`), and the secrets `ledgerly-mcp-workos-key` and `ledgerly-mcp-signin-key`, which that service account is granted. The live app's service, `studio`, was not touched.

To rebuild, copy `mcp-server`, `src/lib` and `src/types` out with `git archive`, so nothing private is uploaded, then run `gcloud builds submit` with `deploy/cloudbuild.yaml`. Deploy the Hosting site from `deploy/hosting`.

## How it works

1. The AI app calls `/mcp`, is refused, and learns from the reply that WorkOS AuthKit issues access.
2. WorkOS sends the person's browser to `/signin` here. They sign in to Ledgerly with Google or a password. The password goes from the page to Google and never reaches this server.
3. This server asks Google who signed in, refuses unverified emails, Budget Portal viewers and accounts not on the list, tells WorkOS the user ID and email, and keeps the sign-in encrypted.
4. WorkOS asks for consent and gives the AI app a token that lasts minutes, for this server only.
5. On each question this server checks the token, opens that person's saved sign-in, and reads Firestore **as that person**, so Ledgerly's own rules still apply.

`/disconnect` lets a person sign in and stop every AI app at once.

| Piece | Choice | Why |
|---|---|---|
| Server | Its own Cloud Run service in `ledgerly-pro` | Separate from the live app |
| Address | A separate Firebase Hosting site in front of it | Cloud Run's own domain mapping is still a preview. Requests end after 60 seconds, which is enough |
| Access for AI apps | WorkOS AuthKit, Standalone Connect | People keep their Ledgerly accounts, and we write no token-issuing code. Free up to 1 million users; its custom domain costs $99 a month and is not needed |
| Saved sign-ins | A second Firestore database, `ledgerly-mcp`, holding only encrypted records | The server's own account never gets access to the books |

## WorkOS settings (the owner does these)

In the WorkOS dashboard, use the **Staging** environment for the made-up test.

1. **Authorization → Permissions:** create `accounts:read`, `transactions:read`, `budgets:read`, `categories:read`, `reports:read` and `recurring:read`. The description is what people see when they consent.
2. **Connect → Configuration:** under **Standalone**, set the external sign-in URI to `https://mcp.ledgerly.business/signin`.
3. In the same place, turn on **Client ID Metadata Document**. Turn on Dynamic Client Registration only if an AI app needs it.
4. Add the resource indicator `https://mcp.ledgerly.business/mcp` and set it as the default.
5. **MCP → Default scopes:** choose the six permissions. Every AI app gets all six; WorkOS cannot limit this per app.
6. Note the AuthKit domain. It is not secret. The API key is: it goes straight into Google Secret Manager and never into chat, a file in this repository, or GitHub.

## Server settings

| Setting | Test with made-up books | Real books |
|---|---|---|
| `LEDGERLY_AUTH_MODE` | `oauth` | `oauth` |
| `LEDGERLY_OAUTH_ISSUER`, `LEDGERLY_OAUTH_JWKS_URL` | AuthKit domain; the same with `/oauth2/jwks` | same |
| `LEDGERLY_MCP_RESOURCE_URL` | `https://mcp.ledgerly.business/mcp` | same |
| `LEDGERLY_MCP_ALLOWED_HOSTS` | The host names Cloud Run receives. Check what Hosting forwards | same |
| `LEDGERLY_FIREBASE_PROJECT_ID`, `_WEB_API_KEY`, `_AUTH_DOMAIN` | Ledgerly's public web settings | same |
| `LEDGERLY_WORKOS_API_KEY` | Secret Manager | Secret Manager |
| `LEDGERLY_DATA_SOURCE` | `synthetic`: everyone sees the same made-up books and no sign-in is kept | `live` |
| `LEDGERLY_SIGNIN_KEY` | not needed | Secret Manager, 32 random bytes in base64 |
| `LEDGERLY_SIGNIN_DATABASE` | not needed | `ledgerly-mcp` |
| `LEDGERLY_ALLOWED_UIDS`, `LEDGERLY_LIVE_READ_APPROVAL` | not needed | each allowed user; `owner-approved-read-only` |

## Steps, each needing approval

1. Deploy with made-up books: a service account with no roles except reading its own secret, the image, the Cloud Run service (1 CPU, 1 GiB, 0 to 1 instances, 30-second timeout, public because tokens protect it), and the Hosting site. One instance only, because rate limits are kept in memory.
2. Add the DNS record Hosting gives, in Cloudflare, set to "DNS only".
3. Add `mcp.ledgerly.business` to Firebase Authentication's authorized domains, so the Google window works there.
4. Connect Claude and check it against the made-up answers.
5. Real books: create the `ledgerly-mcp` database with rules that refuse everyone, and give the service account `roles/datastore.user` with a condition limiting it to that database. **Prove the limit by trying to read the main database as that account.** Then switch the settings.
6. Alerts for errors and sign-in failures, and a budget alert.

**Emergency stop:** remove public access from the Cloud Run service. To end every saved sign-in, change `LEDGERLY_SIGNIN_KEY` or delete the `ledgerly-mcp` database.

## Cost

Personal use should fit in Cloud Run's free allowance. The second database has no free allowance, but each question reads one tiny record from it, so cents at most. Reading the books costs the same as in SECURITY.md. Stored images may cost cents a month.

## Later features, not built

| Feature | What it needs first |
|---|---|
| Suggest or change categories, add or edit transactions, create or edit budgets | Separate write scopes, and calls to Ledgerly's own server routes rather than direct Firestore writes, so its rules and history still apply |
| Approval | The AI proposes, the person confirms in Ledgerly, and only then is anything saved. Proposals expire and can run only once |
| Change history | Who, which app, before, after and approval, kept where the AI app cannot edit it |
| Connection management | A page in Ledgerly that lists connected apps, their scopes and last use, with a revoke button |
| Permissions per app | Choose accounts, date limits and whether descriptions are shared |
| Ramp reconciliation, scheduled reports | Their own read-only design first |

Moving money should stay out of scope.
