FROM node:22-alpine
WORKDIR /app
# no dependencies, so no npm install
COPY LICENSE package.json server.js ./
COPY src ./src
COPY public ./public
COPY presets ./presets
RUN mkdir data && chown node:node data
USER node
ENV HOST=0.0.0.0 PORT=8080 NODE_ENV=production
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "server.js"]
