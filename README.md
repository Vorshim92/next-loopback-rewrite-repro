# Reproduction: middleware rewrites are proxied (EPROTO 500) when `next start -H 127.0.0.1` is combined with `X-Forwarded-Proto: https`

Minimal reproduction for a Next.js bug: when the server is started with an
explicit loopback hostname (`-H 127.0.0.1`), any `NextResponse.rewrite()` from
middleware (proxy) is treated as an **external** rewrite and proxied over the
network back to the server itself. Behind a TLS-terminating reverse proxy
(nginx sending `X-Forwarded-Proto: https`), that self-proxy is attempted over
**TLS against the plain-HTTP port**, failing with `EPROTO` and a 500.

This is the underlying cause of crashes seen with i18n middleware libraries
(next-intl, next-i18n-router) that rewrite localized pathnames, but it
reproduces with a plain rewrite — no third-party code involved.

## Setup

```bash
npm install
npm run build
```

## Reproduce

```bash
# Broken: explicit loopback hostname
npm start -- -H 127.0.0.1 -p 3000
curl -i -H 'X-Forwarded-Proto: https' http://127.0.0.1:3000/a   # → 500
```

Server log:

```
Failed to proxy https://localhost:3000/b Error: write EPROTO ... SSL routines:tls_validate_record_header:wrong version number
```

```bash
# Works: no -H (or -H localhost)
npm start -- -p 3000
curl -i -H 'X-Forwarded-Proto: https' http://127.0.0.1:3000/a   # → 200
```

Note: even **without** `X-Forwarded-Proto`, with `-H 127.0.0.1` the rewrite is
still silently proxied over HTTP back to the server itself (an extra internal
network hop on every rewritten request); it just happens to succeed.

## Root cause

The hostname of the URL seen by middleware and the hostname used by the router
server for the internal/external comparison are normalized **asymmetrically**:

1. The router server builds the comparison URL `initUrl` with the **literal**
   `-H` value, and the scheme from `x-forwarded-proto`
   (`server/lib/router-utils/resolve-routes.ts`):
   `https://127.0.0.1:3000/a`.
2. The URL exposed to middleware goes through `NextURL`, whose `parseURL()`
   rewrites any loopback hostname (`127.0.0.0/8`, `[::1]`) to `localhost`
   (`REGEX_LOCALHOST_HOSTNAME` in `server/web/next-url.ts`). So inside
   middleware, `request.url` is `https://localhost:3000/a`, and
   `NextResponse.rewrite(new URL('/b', request.url))` produces
   `https://localhost:3000/b`.
3. Back in the router server, `getRelativeURL(value, initUrl)`
   (`shared/lib/router/utils/relativize-url.ts`) only relativizes the rewrite
   when the origins match exactly. `https://localhost:3000` ≠
   `https://127.0.0.1:3000`, so the rewrite stays absolute and is handled as an
   external proxy (`resolve-routes.ts`, the `parsedUrl.protocol` check).
4. The proxy target keeps the `https` scheme inherited from
   `x-forwarded-proto`, so `http-proxy` performs a TLS handshake against the
   plain-HTTP port → `EPROTO` → 500.

Without `-H`, both sides fall back to `localhost`, the origins match, and the
rewrite is applied internally.

Related: vercel/next.js#48230 (redirect flavor of the same normalization),
vercel/next.js#31179, vercel/next.js#91844, i18nexus/next-i18n-router#88.
