# Contributing to MoneyMind

1. Fork the repository and create your branch from `main`.
2. From the root, use `nvm use` and verify the npm version in the [dependency guide](docs/engineering/DEPENDENCIES.md).
3. In `backend/`, run `PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci`, `npm run build`, `npm run prisma:validate`, `npm run test:coverage`, `npm run lint` and `npm run validate:merchant-rules`.
4. In `frontend/`, run `npm ci`, `npm run test:coverage`, `npm run test:calculator`, `npm run lint`, `npm run build` and `node scripts/check-build.mjs`.
5. Exercise database changes and database-backed tests with `python3 scripts/migration-rehearsal.py --disposable --coverage` from `backend/`. Use the [migration guide](docs/engineering/DATABASE_MIGRATIONS.md) before authoring changes.
6. Review the [CI gates](docs/engineering/CI_QUALITY_GATES.md). Document any API or environment contract changes and keep reviewed lockfiles in the diff.
