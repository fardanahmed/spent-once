FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
USER node
CMD ["sh", "-c", "npm run migrate && exec node --require ./dist/telemetry.js dist/main"]
