# Protected catalog Preview guard review

Scope: local successor of 8316712, offline verification only. No deploy, provider configuration change, Staging write or automatic #5B HOLD removal is authorized by this document. The final candidate SHA and exact patch are in the separately generated final review packet.

## Build and runtime credentials

The supported safe path is a **credential-free isolated Linux prebuild followed by one `vercel deploy --prebuilt --target preview` upload**. A normal Vercel remote build inherits Preview Secrets at build and runtime. Scrubbing a child environment does not remove credentials from its parent, host filesystem or provider build machinery. This patch does not claim otherwise.

`scripts/preview-build-policy.mjs` admits an explicit environment allowlist, pins a nonfunctional loopback PostgreSQL URL for schema generation, rejects dotenv/linked dependency inputs and root npm config, uses a clean HOME, and forwards no DB password, Supabase key, Vercel/OIDC token, arbitrary secret, proxy or Node/TLS override. The PostgreSQL dummy selects the correct Prisma schema provider; it is not a usable database credential. The public Staging URL is canonical. No real public anon key is required by the existing application build because the legacy public Supabase singleton is unused and is now lazy/disabled in a guarded Preview.

`ZYLO_PREVIEW_BUILD=1` makes the actual Prisma export a throwing facade before constructing any adapter/client. Server upload fetch also refuses build access. `NEXT_PUBLIC_ZYLO_PREVIEW_GUARD=1` is compiled into browser output so the unused public Supabase client cannot bypass the app guard. No synthetic key is substituted and represented as a valid customer-facing provider key.

The build launcher refuses Windows, requires a separate reviewed Linux runner and an exact local `.vercel/project.json` with expected team/project, framework and commands. It rejects the CLI's automatic link/pull fallback. It is not an OS sandbox. The source worktree's shared node_modules junction is for offline tests only and is deliberately rejected as a build input.

Runner prerequisites: clean commit export, no .git/host credentials/auth caches/secret-bearing mounts, dedicated non-root UID, isolated empty HOME, pinned Node/Vercel CLI/dependency image, bounded CPU/RAM/time, verified filesystem/egress controls and sanitized logs. Dependency/framework/font fetching may require an explicit non-DB network allowlist; this was not exercised. Do not start a VM/container or add host firewall rules on the strength of this document alone. No real isolated build was executed in this step.

Build command **inside that admitted runner only**:

```sh
node scripts/preview-build.mjs --reviewed-credential-free-runner
```

Vercel CLI 59.5.0's installed build implementation uses local project settings when present and reads `.vercel/.env.preview.local` only if it exists. This launcher refuses such env files and never passes `--id`, which would fetch deployment build credentials. Verify the exact CLI/image and settings again at execution time. A runner without the required local settings fails before the CLI starts.

After building, the launcher's `inspectPrebuiltArtifact` checks the standalone `.vercel/output` closure, rejects external links, embedded dummy DB literals and runtime-identity/credential overrides in generated function configuration, and hashes a canonical file manifest. Bind that digest to this new candidate in a trusted build receipt. The runtime must not retain `ZYLO_PREVIEW_BUILD=1`, dummy DB URLs, missing-runtime-key overrides or build-only system IDs. If the pinned adapter cannot separate those values from runtime injection, stop; do not patch a generated artifact blindly or represent it as verified. Synthetic artifact tests pass/fail this policy; checking actual Next output remains a real-build prerequisite.

## Default-closed request and data paths

All Preview requests use `proxy.ts` with matcher `/:path*`. No ordinary path/method, cron path, image/static path, app login or Vercel automation bypass header grants admission. Only authenticated **GET** `/api/internal/preview-binding` on the immutable `VERCEL_URL` is excepted. It imports configuration/crypto only, does not import Prisma, Supabase, session/login or application handlers, and performs no network/SQL/function invocation. Failure is generic UNKNOWN/503; evidence is no-store and non-secret.

A successful attestation does **not** unlock routes or mutate an in-memory/global flag. Optional later app access needs a short-lived HMAC admission header, bound to the same deployment ID and non-secret effective-config fingerprint. Wrong/expired/tampered tickets or changed configuration fail closed. Aliases and custom domains remain application-guarded even with a valid ticket; both proxy and independent data barrier require the exact immutable hostname. A build-pinned public quarantine marker keeps the Preview artifact guarded even if runtime platform markers are omitted. No cookie, query-string bypass, ticket issuance endpoint or public global unlock was added.

`lib/preview-request.ts` independently obtains the current Next HTTP context and verifies admission. Prisma query extensions guard model and top-level raw operations while retaining PrismaPromise batching; explicit connect/transaction entrypoints are checked before they start. Background/no-request access fails. Supabase server upload fetch uses the same admission and pins the Staging HTTPS origin, with redirects rejected; auto-refresh/session detection are disabled. This also protects the reviewed data entrypoints if middleware is bypassed. Existing Production/local behavior is retained when Preview guarding is not active.

No server scheduler, instrumentation job or direct provider client outside these reviewed modules was found in the candidate. Client-side homepage polling cannot start before an admitted page loads. Future workers/direct drivers/new network integrations must use the same barrier or remain disabled; this patch is not OS enforcement against arbitrary new code.

Admission tickets permit application operations and are therefore **not issued in this local task or the Preview-only verification phase**. Later issuance requires explicit approval of the intended traffic/writes (including sign-in side effects and the separate synthetic listing limit). Protect the master key on the host/runtime only; never put it in browser assets, URL parameters, process arguments, screenshots or durable evidence. Any browser automation must inject a ticket only for the exact immutable origin, not globally across redirects/third-party requests.

## Same-deployment effective binding

Runtime attestation reads the same process environment that the guarded data clients use. Required identities:

- Platform Preview environment, exact project `prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY` and configured team `team_u65NXxpRF4RdmU2jgzLMTlnm`.
- Provider-supplied immutable `VERCEL_DEPLOYMENT_ID`, immutable `VERCEL_URL`, and host-supplied `ZYLO_PREVIEW_SOURCE_COMMIT` linked to the trusted artifact/upload receipt. Environment strings alone are not provider identity proof.
- DATABASE_URL and DIRECT_DATABASE_URL: exact Staging direct host or Mumbai shared pooler, explicit Staging-scoped user/direct postgres identity, postgres database, supported port, nonempty password, TLS verify-full requested, no duplicate/unsupported parameters. Production reference `uvembydjrayvnrooyywl` is rejected, including decoded DB URLs.
- SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL: exact HTTPS `tltcnxuhrqweyxpxjdtd.supabase.co` origin, no credentials/path/query/fragment.
- Legacy service-role and anon JWT project/role claims must match Staging. Opaque new `sb_secret_`/publishable credentials are UNKNOWN, not guessed. A provider-approved proof mechanism would be needed before admitting those formats.

The endpoint proves **effective configuration identity**, not a successful DB authentication, live TLS handshake, JWT signature validation or authorization/RLS semantics. Those remain separately authorized checks. It reports `credentialAuthentication=NOT_TESTED` and signatureVerified=false. URL TLS configuration must not be reported as an observed authorized socket. No password/token or secret-derived digest is returned; fingerprinting covers non-secret identities only.

The host reviews the new authenticated endpoint response alongside independently obtained control-plane and trusted artifact evidence using `reviewPreviewAttestation`. Deployment ID, exact candidate, team/project, Preview target, immutable hostname, protected-host evidence, build-boundary evidence and fingerprint must agree. Historical Preview evidence fails this review. The review returns unsigned claims only and neither signs a ticket nor changes the application.

## Required Vercel settings and remaining platform limits

No Vercel setting was changed locally. Before a later execution:

1. Keep the original team/project. Ensure automatic platform variables expose the real project/deployment/URL/environment. Set **per-deployment runtime-only** `ZYLO_PREVIEW_GUARD=1`, `ZYLO_PREVIEW_TEAM_ID`, `ZYLO_PREVIEW_SOURCE_COMMIT=<new SHA>`, and a fresh private 256-bit `ZYLO_PREVIEW_ATTESTATION_KEY` retained privately by the host. Never inject the runtime key or writable credentials into the prebuild runner. Do not change shared Production variables.
2. Retain/verify Staging-only runtime DATABASE_URL, DIRECT_DATABASE_URL and Supabase values. Existing sensitive values are not retrievable via env pull; obtain any replacement through an approved private source, never chat. Configure CA trust and verify-full correctly before any later DB use. Do not disable TLS checks to make an admission pass.
3. Use prebuilt upload; do not fall back to a remote build/rebuild. No `--prod`, promotion, Production alias reassignment or automatic remote push. Bind the resulting ID to the new candidate and hashed uploaded artifact, not metadata assertions alone.
4. Current observed SSO policy `all_except_custom_domains` does not cover custom domains. Enumerate every new hostname/alias and effective protection/override; exclude all Production/custom domains from the Preview. Do not weaken protection or use an existing automation bypass to open the app. If provider-wide authentication is required for a custom hostname, use a separately approved stronger protection setting or omit that alias. The application guard independently rejects all non-immutable hostnames.
5. Capture effective cron/job/screenshot/health-probe settings. Any HTTP requests must receive quarantine responses before app handlers; no admission tickets are supplied to automation. Disable unreviewed workers that can bypass these entrypoints. Do not claim the provider is unable to send packets/warm a runtime; the app rejects processing and guarded data operations, while stronger infrastructure traffic denial requires provider enforcement.

**Offline implementation can be reviewed; live deployment remains prerequisite-gated.** A genuinely credential-free build runner, prebuilt runtime-env separation, actual alias/SSO enforcement and provider/source readback cannot be proven by mocks or a VM name. The smallest workable platform alternative is the isolated credential-free prebuild + protected prebuilt upload described here. No new custom credential broker or provider infrastructure was created.
