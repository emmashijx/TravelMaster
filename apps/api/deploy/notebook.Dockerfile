ARG BASE_IMAGE=travelmaster-api:shared-decisions-lqb6tp
FROM ${BASE_IMAGE}
USER root
COPY --chown=node:node apps/api/node_modules/fflate/ /workspace/apps/api/node_modules/fflate/
COPY --chmod=0644 packages/contracts/src/wallet.ts /workspace/packages/contracts/src/wallet.ts
COPY --chmod=0644 apps/api/src/wallet.ts /workspace/apps/api/src/wallet.ts
COPY --chmod=0644 packages/contracts/src/trip-notebook.ts /workspace/packages/contracts/src/trip-notebook.ts
COPY --chmod=0644 apps/api/src/workspace.ts apps/api/src/workspace-postgres.ts apps/api/src/receipts.ts apps/api/src/receipt-types.ts apps/api/src/receipt-recognition.ts apps/api/src/gmail-receipts.ts /workspace/apps/api/src/
COPY --chmod=0644 apps/api/deploy/register-notebook.mjs /workspace/register-notebook.mjs
RUN node /workspace/register-notebook.mjs
USER node
