# Dependency and build baseline

Use Node.js 22 LTS, pinned to 22.23.1 in `.nvmrc`, with npm 10.9.8. The two projects each declare their supported Node and npm range and ship their own lockfile. From the root run `nvm use`, then install separately.

```sh
(cd backend && PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci && npm run build && npm run prisma:validate)
(cd frontend && npm ci && npm run build && node scripts/check-build.mjs)
```

Prisma generation and schema validation use a fixed loopback placeholder and do not connect to a database. Engine binaries may require a public download on a new machine. The clean verification used independent scratch installs with empty npm configuration files and no private dotenv files or production variables. Prisma Client is generated from `backend/prisma/schema.prisma`. The database release entry point remains blocked.

The checkpoint `c42f05daf8f20f2001d9039d3b5572babbc8b566` tracked 1,255 backend and 7,244 frontend files under `node_modules/`. Historical dependency additions were committed and remained in the index after ignore rules were introduced. Removing the two paths from the index leaves recoverable files on disk. No additional generated dependency artifacts were tracked outside those paths. The source, rules, migration history and lockfiles are tracked build inputs. Fresh installs and Prisma generation reproduced the required output.

## npm advisory assessment

Both full lockfiles were audited with `npm audit --json` on 2026-12-28. Each row is an npm audit package entry, with its highest reported severity. Several rows aggregate multiple individual advisories or arise through another listed package. The patched column shows the lockfile version verified by the resulting audit. For removed packages it lists the available upstream version or replacement. “Path” reflects reviewed usage. It does not assert that a particular vulnerability is reachable unless stated.

| Package | Baseline version | Severity | Path and remediation | Patched or replacement | Major upgrade |
| --- | --- | --- | --- | --- | --- |
| backend `body-parser` | 1.20.3 | high | API JSON request parsing is active. Update Express and parser. Specific affected content types vary by advisory. [Advisory](https://github.com/advisories/GHSA-v422-hmwv-36x6) | 1.20.9 | No |
| backend `brace-expansion` | 1.1.12 | high | Tooling expands repository lint globs. Patterns are source-controlled. Update installed line. [Advisory](https://github.com/advisories/GHSA-f886-m6hf-6m8v) | 1.1.22 | No |
| backend `cross-spawn` | 7.0.6 | critical | Development tooling starts local commands. No request-controlled arguments feed this path. Update installed line. [Advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | 7.1.2 | No |
| backend `express` | 4.21.2 | high | API server routes client-controlled HTTP paths and bodies. Update Express 4. | 4.22.3 | No |
| backend `js-yaml` | 4.3.1 | high | Lint configuration tooling parses local YAML. The API does not parse user YAML through it. Update installed line. [Advisory](https://github.com/advisories/GHSA-2883-xcg3-v3hh) | 4.3.3 | No |
| backend `jws` | 3.2.2 | high | JWT signing and verification are used. Application verification uses jsonwebtoken, without JWS streaming. Update transitively. [Advisory](https://github.com/advisories/GHSA-869p-cjfg-cm3x) | 3.2.3 | No |
| backend `minimatch` | 3.1.2 | high | Lint and process-watch tools match local patterns. No request-controlled glob patterns identified. Update installed line. [Advisory](https://github.com/advisories/GHSA-3ppc-4f35-3m26) | 3.1.5 | No |
| backend `path-to-regexp` | 0.1.12 | high | Express matches incoming paths. Update transitive matcher. [Advisory](https://github.com/advisories/GHSA-37ch-88jc-xwx2) | 0.1.13 | No |
| backend `picomatch` | 2.3.1 | high | Development file-watch tooling. Patterns are local. Update installed line. [Advisory](https://github.com/advisories/GHSA-3v7f-55p6-f55p) | 2.3.2 | No |
| backend `proxy-addr` | 2.0.7 | critical | Express computes request IP. Express does not enable trust proxy here. Update transitive dependency. [Advisory](https://github.com/advisories/GHSA-jqcg-44mw-7w3h) | 2.0.8 | No |
| backend `qs` | 6.13.0 | moderate | Express processes client-controlled query strings. Update transitive parser. [Advisory](https://github.com/advisories/GHSA-w7fw-mjwx-w883) | 6.16.3 | No |
| backend `semver` | 7.7.3 | moderate | Development dependency version checks. No user-controlled API input identified. Update installed line. [Advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | 7.8.6 | No |
| frontend `@babel/core` | 7.28.5 | low | Vite transforms local source and JSX. No runtime user-source transform identified. Update build dependency. [Advisory](https://github.com/advisories/GHSA-4x5r-pxfx-6jf8) | 7.29.21 | No |
| frontend `@remix-run/router` | 1.23.0 | high | Router 6 implementation used in SPA routing. Move to the patched React Router 7 line, which replaces this package. [Advisory](https://github.com/advisories/GHSA-2w69-qvjg-hvjx) | React Router 7.18.8 | Yes |
| frontend `@vitejs/plugin-react` | 3.1.0 | low | Build and dev plugin, flagged via Vite. Update as a compatible pair with patched Vite. | 4.7.0 | Yes |
| frontend `axios` | 1.13.2 | high | Unused by application source. The SPA uses fetch. Remove dependency. [Advisory](https://github.com/advisories/GHSA-3p68-rc4w-qgx5) | 1.23.0 (removed) | No |
| frontend `baseline-browser-mapping` | 2.8.23 | moderate | Build tooling selects target browsers. Update. [Advisory](https://github.com/advisories/GHSA-w5vr-8v7q-w6rv) | 2.11.46 | No |
| frontend `brace-expansion` | 1.1.18 | high | Tooling expands repository lint globs. Patterns are source-controlled. Update installed line. [Advisory](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) | 1.1.22 | No |
| frontend `browserslist` | 4.27.0 | high | Build tooling resolves browser targets. No runtime query builder. Update. [Advisory](https://github.com/advisories/GHSA-c83g-rgw3-j3cx) | 4.30.0 | No |
| frontend `cross-spawn` | 7.0.6 | critical | Development tooling starts local commands. No request-controlled arguments feed this path. Update installed line. [Advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | 7.1.2 | No |
| frontend `es-toolkit` | 1.42.0 | high | Recharts uses it in the dashboard bundle. No direct app invocation of the affected API identified. Update. [Advisory](https://github.com/advisories/GHSA-mc5p-3gj7-h877) | 1.54.0 | No |
| frontend `esbuild` | 0.18.20 | moderate | Vite dev and build tooling. The standalone esbuild server path is unused. Update transitively via Vite. [Advisory](https://github.com/advisories/GHSA-67mh-4wv8-2f99) | 0.25.12 | Yes, pre-1.0 minor |
| frontend `follow-redirects` | 1.15.11 | moderate | Axios Node HTTP transport. No application use. Remove with Axios. [Advisory](https://github.com/advisories/GHSA-r4q5-vmmm-2653) | 1.16.3 (removed) | No |
| frontend `form-data` | 4.0.5 | high | Axios Node multipart transport. Browser uploads use native APIs. Remove with Axios. [Advisory](https://github.com/advisories/GHSA-hmw2-7cc7-3qxx) | 4.0.7 (removed) | No |
| frontend `js-yaml` | 4.3.1 | high | Lint configuration tooling parses local YAML. The API does not parse user YAML through it. Update installed line. [Advisory](https://github.com/advisories/GHSA-2883-xcg3-v3hh) | 4.3.3 | No |
| frontend `nanoid` | 3.3.11 | high | PostCSS tooling transitively uses this package. No app use for security IDs. Update. [Advisory](https://github.com/advisories/GHSA-28wg-ghj8-5hjv) | 3.3.20 | No |
| frontend `postcss` | 8.5.6 | high | Processes source-controlled CSS at build time. No untrusted CSS input. Update. [Advisory](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) | 8.5.35 | No |
| frontend `react-router` | 6.30.1 | high | Declarative route matching consumes browser URLs and uses the affected code path. SSR hydration and Data Router redirect paths are unused. Upgrade. [Advisory](https://github.com/advisories/GHSA-9jcx-v3wj-wh4m) | 7.18.8 | Yes |
| frontend `react-router-dom` | 6.30.1 | high | Declarative browser adapter affected via React Router. Upgrade with router. | 7.18.8 | Yes |
| frontend `rollup` | 3.29.5 | high | Production bundler and generated assets. Audit flags build-time/transformed-output risk. Update via Vite. [Advisory](https://github.com/advisories/GHSA-mw96-cpmx-2vgc) | 4.71.1 | Yes |
| frontend `semver` | 6.3.1 | moderate | Development dependency version checks. No user-controlled API input identified. Update installed line. [Advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | 6.3.2 | No |
| frontend `source-map-js` | 1.2.1 | high | Build-time source maps. No user-supplied maps in the runtime. Update. [Advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | 1.3.0 | No |
| frontend `vite` | 4.5.14 | critical | Development server and production bundler. Affected dev request handling can matter when exposed. Upgrade to patched Vite 6 and keep development server local. [Advisory](https://github.com/advisories/GHSA-g4jq-h2w9-997c) | 6.4.6 | Yes |

The baseline audit found 12 backend entries (2 moderate, 8 high, 2 critical) and 21 frontend entries (2 low, 4 moderate, 13 high, 2 critical). Both final lockfiles returned zero known advisories at scan time. Zero matches depends on registry data and scan date. The highest-impact upgrades were Vite 4 to 6 and React Router 6 to 7 for confirmed advisories. React remains on 18 and Express on 4. The tested c8 configuration overrides only its `test-exclude` copies of glob and minimatch to patched versions. Revisit the override when upstream adopts patched versions within its ranges. Passport and its Google strategy were unused after the OAuth rewrite and were removed.

ESLint 8 and some of its transitive packages still emit deprecation notices. Plan a flat-config migration separately and keep the current warnings visible. No broad or forced audit fix was used.

[Node release schedule](https://github.com/nodejs/release#release-schedule) · [Vite critical advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) · [React Router matchRoutes advisory](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) · [React Router v7 compatibility](https://reactrouter.com/changelog)
