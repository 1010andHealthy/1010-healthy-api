FROM node:24-bookworm-slim
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY gateway.mjs serve.mjs access.mjs access.test.mjs ./
RUN node --test access.test.mjs
COPY public/ ./public/
RUN node --input-type=module -e "import fs from 'node:fs';import {X509Certificate} from 'node:crypto';const r=await fetch('https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt',{redirect:'error'});const pem=await r.text();if(!r.ok||!new X509Certificate(pem).ca)throw Error('Missing CA');fs.writeFileSync('ca.pem',pem)"
USER node
CMD ["node","serve.mjs"]
