# ---------- Build stage ----------
FROM node:22-alpine AS build
WORKDIR /app

# Prisma's engines need OpenSSL on Alpine. It must be installed BEFORE `prisma generate`,
# otherwise the client is generated for the wrong OpenSSL version and fails at runtime.
RUN apk add --no-cache openssl

COPY package*.json ./
# package.json has "postinstall": "prisma generate", so the schema must already be here when npm installs
COPY prisma ./prisma
# `npm ci` needs package-lock.json to match package.json; fall back to `npm install` if it does not
RUN npm ci || npm install

COPY . .
RUN npx prisma generate && npm run build

# ---------- Run stage ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl

COPY --from=build /app/package*.json ./
# node_modules is copied whole (not `npm ci --omit=dev`) because the container also needs the Prisma CLI
# (migrate deploy) and ts-node (prisma db seed), plus the generated Prisma client.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
# `prisma db seed` runs prisma/seed.ts with ts-node: it needs tsconfig.json and the enums in src/
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/src ./src
RUN mkdir -p uploads

EXPOSE 3000
# 1) apply prisma/migrations (tables + CHECK rules)  2) start the API
# SEED=true (set in the root docker-compose.yml) loads the demo accounts + catalogue; the seed is idempotent.
CMD ["sh", "-c", "npx prisma migrate deploy && if [ \"$SEED\" = \"true\" ]; then npx prisma db seed; fi && node dist/main.js"]
