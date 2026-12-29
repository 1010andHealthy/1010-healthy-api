FROM node:24-bookworm-slim
WORKDIR /srv
RUN npm install --no-save --ignore-scripts --no-audit --no-fund express@4.22.3 @electric-sql/pglite@0.6.4
COPY crm-intake.js checkout-policy.js inquiry-digest.js ./
COPY review/site-inquiries.sql review/inquiry-queue.sql review/inquiry-client.mjs review/help-stage.mjs review/test-stage-lock.mjs review/test-help-stage.mjs review/railway-check.mjs ./review/
USER node
CMD ["node","review/railway-check.mjs"]
