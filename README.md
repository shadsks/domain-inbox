# domain-inbox

Read and reply to mail for all your custom domains from one inbox — replying **from the address the mail was sent to** — without Gmail "Send as", Google Workspace, or a mail-server migration.

> Why now: Google ends "Send as" for third-party addresses in January 2027
> (https://support.google.com/mail/answer/17101213).

**Status:** early MVP (v0.1). Not production-hardened. [MIT licensed](LICENSE).

## How it works

1. Your forwarder (Cloudflare Email Routing) hands each incoming message to a small Email Worker you deploy.
2. The Worker posts the raw message, HMAC-signed, to your own Convex deployment at `POST /inbound`.
3. You read mail in a realtime web app that is also an installable PWA, grouped by thread and alias.
4. Replies go out through **your own** sending provider (Resend or Amazon SES), from the alias the message was addressed to, with `In-Reply-To` and `References` set. A copy is stored in the thread.

```text
Cloudflare Email Routing
        │  raw MIME
        ▼
Email Worker  --HMAC-->  Convex /inbound  -->  parse, thread, store
                                                │
React PWA  <--- realtime queries --------------─┘
    │
    └── reply as alias --> Resend or Amazon SES --> recipient
```

Secrets (provider keys, the HMAC secret, the login passphrase) stay in Convex environment variables. The browser only receives a session token and your deployment URL.

## Features (v0.1)

- Catch-all friendly: aliases are discovered from the envelope recipient (or `To` / `Cc` if the envelope is missing)
- Threaded inbox, per-alias filter, search over the latest 200 threads, mark read on open
- Attachments stored in Convex file storage, original raw message kept
- Reply and new message with **From = an alias you choose** (default is the address the mail was sent to)
- Reply-all fills Cc and leaves your own aliases off the recipient list
- Pluggable outbound send: Resend and Amazon SES API v2, selected in Setup
- `domain-inbox doctor` — checks SPF, DKIM, DMARC, and MX
- `domain-inbox worker-snippet` — prints the Email Worker
- Single-user passphrase login
- Self-hosted: your Convex project, your provider account, your keys

## Not in v0.1

- IMAP or JMAP, so the Gmail and Apple Mail apps are not clients
- SMTP submission relay
- Multi-user accounts, spam filtering, calendar, contacts
- Merging threads when a reply is stored before the message it references

## Prerequisites

- Node.js 20 or newer
- Go 1.22 or newer (for the `doctor` command)
- A [Convex](https://convex.dev) account
- A Cloudflare account with Email Routing on the domain
- A Resend API key or Amazon SES credentials for a domain you are allowed to send from

## Setup

### 1. Install and start Convex

```bash
git clone <repo-url>
cd domain-inbox
npm install
npx convex dev
```

`npx convex dev` creates a deployment and writes `VITE_CONVEX_URL` to `.env.local`. Leave it running while you develop. Use `npx convex deploy` only when you want a production deployment. This repository does not deploy anything for you.

### 2. Set Convex environment variables

Generate a secret with `openssl rand -hex 32`. Then:

```bash
npx convex env set OWNER_PASSWORD 'a long passphrase'
npx convex env set INBOUND_HMAC_SECRET 'paste-the-same-value-into-the-worker'
npx convex env set RESEND_API_KEY 're_...'
```

Amazon SES instead of, or in addition to, Resend:

```bash
npx convex env set AWS_ACCESS_KEY_ID 'AKIA...'
npx convex env set AWS_SECRET_ACCESS_KEY '...'
npx convex env set AWS_REGION 'us-east-1'
# optional temporary credentials
npx convex env set AWS_SESSION_TOKEN '...'
```

Names and where they live are listed in [`.env.example`](.env.example). Do not commit real values. The React app only needs `VITE_CONVEX_URL`.

### 3. Run the app

```bash
npm run dev
```

Open the printed local URL, sign in with `OWNER_PASSWORD`, and use **Setup** to:

1. Copy the inbound URL (`https://<deployment>.convex.site/inbound`).
2. Add an alias if you want to send before any mail has arrived.
3. Choose Resend or SES. Setup reports whether the matching key is present. It never shows the key.

### 4. Check DNS before you send

```bash
go build -o domain-inbox ./cmd/domain-inbox
./domain-inbox doctor example.com
./domain-inbox doctor example.com --dkim-selector resend
./domain-inbox doctor example.com --json
```

The command looks up records only. It exits `0` when nothing failed (warnings are allowed), `1` when a check failed, and `2` on usage errors.

| Check | Pass | Warn | Fail |
| --- | --- | --- | --- |
| SPF | One `v=spf1` record ending in `-all` or `~all` | `?all`, or no all mechanism | Missing, multiple records, or `+all` |
| DKIM | A TXT record at the selector you pass, or at a common selector | No key at the common selectors when you did not pass one | Selector you named is missing or revoked (`p=` empty) |
| DMARC | `p=quarantine` or `p=reject` | `p=none` | No `_dmarc` record |
| MX | At least one MX | No MX yet | Lookup error |

SPF and DKIM still have to match the provider you send through. `doctor` does not log in to Resend or SES, and it does not prove alignment. Publish the records those providers show you for the domain, then re-run `doctor`.

### 5. Deploy the Email Worker

The worker source is [`worker/src/index.js`](worker/src/index.js). `domain-inbox worker-snippet` prints the same file, with your inbound URL in a comment:

```bash
./domain-inbox worker-snippet --inbound-url https://<deployment>.convex.site/inbound
```

From `worker/`:

```bash
npx wrangler secret put INBOUND_URL
npx wrangler secret put INBOUND_HMAC_SECRET
npx wrangler deploy
```

`INBOUND_HMAC_SECRET` must match the Convex value. The signature is hex HMAC-SHA256 of `unixSeconds + "." + sha256Hex(rawMessage)`, sent as `X-Domain-Inbox-Timestamp` and `X-Domain-Inbox-Signature`. Timestamps more than five minutes off are rejected.

In the Cloudflare dashboard, open Email Routing for the domain, add a route (a catch-all is the usual choice), and set the action to this worker. Routing must already be enabled for the domain, which publishes Cloudflare's MX records.

The worker refuses messages over 10 MB. Cloudflare Email Routing's own inbound limit is 25 MiB ([limits](https://developers.cloudflare.com/email-service/platform/limits/), read 2026-12-06). A 5xx or 429 from Convex is thrown so the platform can retry. Other 4xx responses reject the message during SMTP.

### 6. Send a reply

Open a thread. **From** defaults to the alias the message was sent to; the menu lists your other aliases. **Reply all** adds the other recipients except your aliases. Send stores the outbound copy in the thread, including a failed attempt and the provider error (with API keys redacted).

## Development

```bash
npm test          # message parsing, threading, HMAC, providers
npm run typecheck
npm run build
go test ./...
```

`npm run codegen` regenerates `convex/_generated` after backend changes. `npx convex dev` does that too.

## Sending rules

Replies are sent through *your* provider account, so that provider's terms apply. Use this for one-to-one replies to people who wrote to you — not bulk or cold email. Check your provider's policy for personal and low-volume use before relying on it.

This app does not use Cloudflare Email Sending. Outbound mail is Resend or Amazon SES only. Cloudflare's free-plan rule about verified destination addresses applies to Cloudflare's own sending product, not to mail you send with another provider's API.

## Privacy

Mail bodies live in your Convex deployment. The Cloudflare worker and the sending provider see message content in transit. The PWA shows plain text by default. The HTML view is sanitized and framed with scripts disabled; remote images stay unloaded unless you opt in. The page sends `noindex`.

## Provenance

This project is independently written, clean-room. No code, copy, designs, or branding were taken from any commercial product, and no code was copied from other mail software. See [NOTICE](NOTICE).

## Project layout

| Path | What it is |
| --- | --- |
| `convex/` | Schema, inbound HTTP action, inbox queries, send action |
| `shared/` | MIME parser, threading, HMAC, Resend and SES adapters |
| `src/` | React PWA |
| `worker/` | Cloudflare Email Worker |
| `cmd/domain-inbox/` | `doctor` and `worker-snippet` |

## Unknowns

These are not settled by this repository:

1. **Provider terms for personal replies.** Resend and Amazon SES forbid unsolicited bulk mail. Whether a given account may send low-volume replies from a custom domain is the operator's to confirm in the current provider terms. This tree does not ship a legal interpretation.
2. **Message-ID rewriting.** The send adapters set `Message-ID`, `In-Reply-To`, and `References`. Resend's retrieve-email call is used when it returns a `message_id`. If a provider replaces the Message-ID and does not tell us the new value, the next inbound reply can open a new thread.
3. **Deliverability** for a new domain depends on DNS, provider reputation, and the receiving mailbox. `doctor` checks that records exist. It does not send a probe.
4. **Search** covers subject, snippet, and alias text on the latest 200 threads in the current filter. It does not search attachment contents or older threads.
5. **Login** is a single shared passphrase. There is no rate limit. Anyone who can reach the deployment URL can attempt it.
6. **MIME coverage** is the common case: multipart mixed and alternative, base64, quoted-printable, RFC 2047 encoded words, and a basic `filename*` parameter. Nesting is capped. Unusual encodings can fail the ingest job; the failure is listed in Setup, and the raw file remains in storage when parsing got that far.
7. **Out-of-order mail** (a reply stored before the original) is not merged into one thread.
8. **Alias identity** lowercases the local part. `Hello@` and `hello@` are the same alias.
9. **Gmail on mobile** cannot be a client of this inbox without IMAP or JMAP, which is out of scope.
10. **SMTP relay** for desktop and phone mail apps is not included.

## License

MIT. Copyright (c) 2026 Shadrach P. Yepes.
