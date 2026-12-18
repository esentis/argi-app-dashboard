FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV HOST=0.0.0.0
EXPOSE 4310
# Mount config.json, credentials/ and data/ (see README, "Docker").
CMD ["node", "server/index.js"]
