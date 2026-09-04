# Stage 1: Build
# Pinned to an exact patch rather than a moving `node:20-alpine` tag so a rebuild
# can never silently pick up a different Node 20.x runtime.
FROM node:20.19.6-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package*.json ./
COPY prisma ./prisma/
COPY prisma.config.ts ./
COPY tsconfig.json ./

RUN npm install

# Copy source code
COPY . .

# Generate Prisma Client (-> ./generated/prisma) and Build (-> ./build)
RUN npx prisma generate
RUN npm run build

# Stage 2: Production
FROM node:20.19.6-alpine

WORKDIR /app

ENV NODE_ENV=production

# Install production dependencies
COPY package*.json ./
RUN npm install

# Copy built assets and config
COPY --from=builder /app/build ./build
COPY --from=builder /app/generated ./generated
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/node_modules ./node_modules

EXPOSE 8091

# Runs build/src/index.js (see package.json "start")
CMD ["npm", "start"]
