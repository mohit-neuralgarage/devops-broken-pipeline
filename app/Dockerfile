# ---------- build ----------
FROM node:20.15.1-alpine AS build
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---------- runtime ----------
FROM node:20.15.1-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /usr/src/app

# dumb-init reaps and forwards SIGTERM, which Node does not receive
# reliably as PID 1. Without it graceful shutdown never fires.
RUN apk add --no-cache dumb-init

COPY --from=build --chown=node:node /usr/src/app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node server.js ./

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init","--"]
CMD ["node","server.js"]
