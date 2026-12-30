FROM node:24-bookworm-slim
WORKDIR /srv
COPY phone.mjs ./
USER node
CMD ["node","phone.mjs"]
