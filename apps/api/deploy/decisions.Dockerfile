ARG BASE_IMAGE=travelmaster-api:gcp-phase1-20261129
FROM ${BASE_IMAGE}
USER root
COPY packages/contracts/src/decisions.ts /workspace/packages/contracts/src/decisions.ts
COPY apps/api/src/decisions.ts apps/api/src/decisions-postgres.ts /workspace/apps/api/src/
COPY apps/api/deploy/register-decisions.mjs /workspace/register-decisions.mjs
RUN node /workspace/register-decisions.mjs
USER node
