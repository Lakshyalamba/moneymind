FROM node:22.23.1-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS node-runtime
FROM python:3.11-alpine@sha256:66efe2080936ef8bc36355278e0df15159d1287a020af34176d0079e9b8d4586 AS python-runtime
RUN apk add --no-cache \
    apk-tools=3.0.15-r0 libapk=3.0.15-r0 \
    busybox=1.38.0-r13 busybox-binsh=1.38.0-r13 ssl_client=1.38.0-r13 \
    musl=1.2.6-r9 musl-utils=1.2.6-r9 krb5-libs=1.22.5-r0 \
    libgcc=15.2.0-r9 libstdc++=15.2.0-r9 sqlite-libs=3.54.1-r2 \
    openssl=3.5.10-r0

FROM python-runtime AS build
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && test "$(node --version)" = v22.23.1 \
    && test "$(npm --version)" = 10.9.8
WORKDIR /source
COPY backend/package.json backend/package-lock.json backend/
COPY frontend/package.json frontend/package-lock.json frontend/
COPY backend/statement-worker/requirements.txt backend/statement-worker/
RUN PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --omit=dev --prefix backend --no-audit \
    && npm ci --prefix frontend --no-audit \
    && python -m venv --without-pip /opt/moneymind/statement-venv \
    && python -m pip --python /opt/moneymind/statement-venv install --no-cache-dir --no-compile \
       --require-hashes --only-binary=:all: -r backend/statement-worker/requirements.txt
COPY . .
RUN npm run build --prefix backend \
    && VITE_MONEYMIND_HOSTED_PORTFOLIO=1 npm run build --prefix frontend
ARG SOURCE_REVISION
RUN test -n "$SOURCE_REVISION" \
    && digest="$(python backend/scripts/release-artifact.py build /tmp/release.tar --revision "$SOURCE_REVISION")" \
    && python backend/scripts/release-artifact.py promote /tmp/release.tar "$digest" /verified --revision "$SOURCE_REVISION"

FROM python-runtime AS runtime
RUN python -m pip uninstall --yes setuptools wheel pip \
    && rm -rf /usr/local/lib/python3.11/ensurepip
ARG SOURCE_REVISION
LABEL org.opencontainers.image.source="https://github.com/Lakshyalamba/moneymind" \
      org.opencontainers.image.revision="$SOURCE_REVISION"
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=build /verified/ /app/
COPY --from=build /source/backend/node_modules/ /app/backend/node_modules/
COPY --from=build /opt/moneymind/statement-venv/ /opt/moneymind/statement-venv/
ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    MONEYMIND_HOSTED_PORTFOLIO=1 \
    MONEYMIND_SKIP_ENV_FILE=1 \
    MONEYMIND_STATEMENT_PYTHON=/opt/moneymind/statement-venv/bin/python \
    PORT=10000
WORKDIR /app/backend
USER 10001:10001
EXPOSE 10000
CMD ["node", "--no-experimental-sqlite", "src/bootstrap.js"]
