FROM node:20-alpine AS deps
WORKDIR /usr/src/application
COPY package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /usr/src/application
ENV NODE_ENV=production
COPY --from=deps /usr/src/application/node_modules ./node_modules
COPY package*.json ./
COPY server.js .
EXPOSE 3000
CMD ["node", "server.js"]
