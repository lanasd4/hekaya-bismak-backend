# n8n for a free host (Render): imports the credential and the workflows on every start, then runs n8n.
FROM n8nio/n8n:3.5.4
USER root
COPY render/prepare.js render/start.sh /opt/hekaya/
COPY workflows /opt/hekaya/workflows
RUN chmod +x /opt/hekaya/start.sh && chown -R node:node /opt/hekaya
USER node
ENV N8N_BLOCK_ENV_ACCESS_IN_NODE=false N8N_DIAGNOSTICS_ENABLED=false N8N_PERSONALIZATION_ENABLED=false N8N_RUNNERS_BROKER_PORT=5680
ENTRYPOINT ["tini", "--"]
CMD ["/opt/hekaya/start.sh"]
