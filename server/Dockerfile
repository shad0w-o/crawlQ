FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY src ./src
USER node

# node itself is PID 1, so it gets SIGTERM directly. Migrations run in Heroku's release phase (heroku.yml).
CMD ["node", "src/index.js"]
