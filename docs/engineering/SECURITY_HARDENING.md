# Calculator and HTTP security policy

## Calculator

The dashboard utility evaluates only ASCII decimal numbers, decimal points, unary minus, parentheses, addition, subtraction, multiplication and division. The UI also accepts the × and ÷ glyphs. The percent button preserves remainder semantics. Spaces and tabs are allowed between tokens. Multiplication, division and remainder bind more tightly than addition and subtraction. Binary operators at the same precedence associate left to right.

The parser accepts at most 128 characters and 16 nested unary or parenthesized levels. Each input number and intermediate result must be finite and at most 10¹² in absolute value. Zero divisors, unknown characters, malformed expressions, adjacent operands, identifiers, property access, string literals and function calls return an error. Results use up to 10 fractional digits, plain decimal notation, no group separators and no negative zero. This convenience calculator uses JavaScript numbers and stays outside authoritative financial calculations.

The read-only display accepts number and operator keys, parentheses, Enter or equals, Escape and Backspace when focused. The on-screen sign control toggles the trailing numeric operand. ESLint blocks dynamic JavaScript expression execution in application source. The calculator tests assert arithmetic, bounds, allowlisted input, controls and malicious-looking strings.

## SPA and API headers

- The Netlify `frontend/public/_headers` file ships in the Vite output. Vercel reads `frontend/vercel.json` when the project root is `frontend/`. The artifact check verifies matching policies and local script entry points.
- Serve the SPA document with `default-src 'none'`, same-origin scripts, style sheets, fonts and API requests, images from the same origin plus data and blob URLs, and explicit restrictions on framing, plug-ins, document bases and forms. Script element and attribute policies allow only packaged scripts. Inline style attributes support existing chart and UI layout. Responses also set `nosniff`, `DENY` framing and a no-referrer policy.
- Express JSON responses deny resource loads. Swagger HTML uses its own CSP with a fresh per-response nonce, no caching, and integrity-pinned Swagger UI assets from jsDelivr. The remote spec validator is disabled. Verify browser rendering when external Swagger assets are available.
- The already-required same-origin `/api` reverse proxy must take precedence over the SPA fallback so browser API calls and OAuth callback reach Express. Google authorization is a top-level navigation. No Google origin is required in `connect-src` or `script-src` for the current server-mediated flow. Existing cookies, CSRF, CORS and OAuth constraints apply.
- Serve the SPA and API to browsers over HTTPS in hosted environments. Configure HTTPS redirects and HSTS at the TLS terminator once all affected hosts are ready. Preserve upstream API headers through the proxy. On Netlify, static `_headers` rules apply to static assets. Verify the API ingress or backend separately since proxy responses follow upstream header rules.

## Rollout and verification

An approved staging rollout should first apply the SPA policy as `Content-Security-Policy-Report-Only` in the staging host configuration. Inspect console violations and network requests on the landing page, sign-in, deep-link reload, calculator, charts, export, webhook setup, session refresh and Google sign-in and linking with staging accounts. Avoid capturing credentials or user URLs in browser diagnostics. Verify that the enforceable policy appears on the HTML response and deep links, then exercise the same journeys under enforcement. Verify real same-origin API routing and cookies, HTTPS and egress separately. Run the release gate checks before production approval. No host settings were changed during P0.4.

[Netlify custom headers](https://docs.netlify.com/manage/routing/headers/) · [Vercel project headers](https://vercel.com/docs/project-configuration/vercel-json#headers) · [OWASP CSP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html)

## Historical credential exposure

The stock secret-scanner rules found no matches in Git history. A focused review of removed environment files found credential-bearing external PostgreSQL DSNs in historical `backend/.env` versions associated with `18ba1fe`, `9df5ab0`, `ca39a96` and `e630812`. Three distinct file versions carried these candidates. The targeted dotenv rule now checks this assignment pattern. The credentials' current validity and database ownership were left untested.

The database owner should treat these historical values as exposed, identify the corresponding principals through the hosting inventory, revoke or rotate them through approved secret management, verify that active services use replacements, and review database authentication/access logs for unexpected use. Preserve redacted commit evidence. Decide whether a coordinated history cleanup is required after containment, accounting for existing clones, forks and provider-side caches. P0.4 did not contact the database, rotate credentials or rewrite history.

The independent review recorded the [credential incident runbook](CREDENTIAL_INCIDENT.md) and [production release blockers](RELEASE_READINESS.md).
