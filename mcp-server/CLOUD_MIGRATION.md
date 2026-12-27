# Moving to Cloud Run

A plan only. Nothing here has been deployed. Target: `https://mcp.ledgerly.business/mcp`.

## What is ready

The HTTP server keeps no session between requests, stops cleanly, writes its audit log to standard error in a container, checks Host and Origin, and refuses to listen beyond this Mac unless container mode, OAuth and allowed host names are all set. `deploy/Dockerfile` is written but untested, because Docker is not installed here.

## What is missing: the sign-in service

Claude and ChatGPT expect OAuth 2.1. Firebase Authentication signs people in but does not issue OAuth tokens to other apps. Something must sit between them, let a person sign in with their Ledgerly account, show a consent page with the scopes, and issue tokens for this server with the Firebase user ID as `sub`.

| Option | For | Against |
|---|---|---|
| Hosted identity service that accepts Firebase as a login | Least security code to write | Another company, possible monthly cost |
| Self-hosted open-source OAuth server | Control, no per-user fee | Another service to run and patch |
| Write one inside Ledgerly | No new vendor | Most risk; not recommended |

It must support PKCE, resource indicators (RFC 8707), refresh token rotation, revocation, and Client ID Metadata Documents, with dynamic registration for older clients. Claude's callback is `https://claude.ai/api/mcp/auth_callback`.

## Steps, each needing approval

1. Choose the sign-in service and test it with made-up data.
2. Create a service account for this server only: a custom role with `datastore.entities.get`, `datastore.entities.list` and `firebaseauth.users.get`. No key file.
3. Build the image and store it in Artifact Registry.
4. Deploy with 1 CPU, 1 GiB memory, 0 minimum and 1 maximum instance, concurrency 20, 30-second timeout. Allow public requests, since OAuth protects them. The rate limit is kept in memory, so more than one instance would need a shared one.
5. Put any secret in Secret Manager. The server itself needs none for OAuth: it checks tokens with public keys.
6. Map `mcp.ledgerly.business`: add the DNS record Cloud Run gives. Google issues the HTTPS certificate. Check that the region supports domain mapping, or use a load balancer, which costs more.
7. Set `LEDGERLY_AUTH_MODE=oauth`, the issuer, key and resource addresses, `LEDGERLY_MCP_ALLOWED_HOSTS`, and for live data `LEDGERLY_FIREBASE_PROJECT_ID`, `LEDGERLY_LIVE_READ_APPROVAL` and `LEDGERLY_ALLOWED_UIDS`. A hosted server would use the service account, which Firestore rules do not limit, so the uid checks in SECURITY.md matter more there.
8. Alert on 5xx errors, sign-in failures, latency and Firestore reads. Set a budget alert.

**Rollback:** send traffic back to the previous Cloud Run revision. **Emergency stop:** remove public access from the service or the role from its service account.

## Cost

Cloud Run includes 2 million requests, 180,000 CPU-seconds and 360,000 GiB-seconds a month free, so personal use should cost about nothing. Firestore reads are covered in SECURITY.md. Extra costs could come from the sign-in service, a load balancer, or stored images and logs.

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
