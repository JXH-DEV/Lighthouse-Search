FROM node:22-bookworm-slim AS node

FROM searxng/searxng:2026.12.11-810901eb5
USER root
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY LICENSE package.json server.js ./
COPY src ./src
COPY public ./public
COPY presets ./presets
COPY deploy/searxng/settings.yml /etc/searxng/settings.yml
COPY deploy/huggingface/start.sh ./start.sh
RUN chmod 755 start.sh && mkdir -p data /var/cache/searxng && chown -R 1000:1000 /app /var/cache/searxng
USER 1000
ENV HOST=0.0.0.0 PORT=7860 NODE_ENV=production TRUST_PROXY=private POLICY_PRESET=islamic-academic PYTHONDONTWRITEBYTECODE=1
EXPOSE 7860
ENTRYPOINT ["/app/start.sh"]
