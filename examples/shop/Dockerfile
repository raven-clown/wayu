# One image for every layout. MODULES decides what a container runs.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY *.ts ./
USER node
EXPOSE 3000 9090
# No npm here: node has to get SIGTERM itself.
CMD ["node", "main.ts"]
