FROM node:24-bookworm-slim
WORKDIR /srv
RUN npm install --no-save --ignore-scripts --no-audit --no-fund express@4.22.3 @electric-sql/pglite@0.6.4
COPY crm-intake.js checkout-policy.js ./
COPY review/site-inquiries.sql review/help-stage.mjs ./review/
USER node
CMD ["node","review/help-stage.mjs"]
