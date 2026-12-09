ARG BASE_IMAGE=travelmaster-api:shared-decisions-lqb6tp
FROM ${BASE_IMAGE}
USER root
COPY packages/contracts/src/trip-notebook.ts /workspace/packages/contracts/src/trip-notebook.ts
COPY apps/api/src/workspace.ts apps/api/src/workspace-postgres.ts apps/api/src/receipts.ts apps/api/src/receipt-types.ts apps/api/src/receipt-recognition.ts apps/api/src/gmail-receipts.ts /workspace/apps/api/src/
COPY apps/api/deploy/register-notebook.mjs /workspace/register-notebook.mjs
RUN node /workspace/register-notebook.mjs
USER node
