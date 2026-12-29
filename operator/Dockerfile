FROM node:24-bookworm-slim
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY gateway.mjs serve.mjs ./
COPY public/ ./public/
USER node
CMD ["node","serve.mjs"]
