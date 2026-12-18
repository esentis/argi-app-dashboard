FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts
# Settings, keys and the database all live in /app/data: mount it to keep them.
ENV HOST=0.0.0.0 DATA_DIR=/app/data CONFIG_FILE=/app/data/config.json CREDENTIALS_DIR=/app/data/credentials
EXPOSE 4310
CMD ["node", "server/index.js"]
