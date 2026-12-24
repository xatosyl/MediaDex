FROM alpine:3.21

LABEL org.opencontainers.image.title="MediaDex" \
      org.opencontainers.image.description="Self-hosted personal movie and series catalog manager" \
      org.opencontainers.image.source="https://github.com/xatosyl/MediaDex" \
      org.opencontainers.image.licenses="Apache-2.0"

RUN apk add --no-cache \
        python3 \
        py3-flask \
        py3-flask-sqlalchemy \
        py3-flask-wtf \
        py3-requests \
        py3-dotenv \
        py3-waitress \
        tzdata \
    && addgroup -g 1000 -S mediadex \
    && adduser -u 1000 -S -D -H -h /app -s /sbin/nologin -G mediadex mediadex

WORKDIR /app

COPY --chown=mediadex:mediadex run.py config.py LICENSE NOTICE ./
COPY --chown=mediadex:mediadex app/ ./app/

RUN rm -rf /app/app/styles /app/app/static/covers \
    && mkdir -p /app/data/covers /app/data/backups \
    && chown -R mediadex:mediadex /app/data

ENV HOST=0.0.0.0 \
    PORT=5000 \
    DATA_DIR=/app/data \
    PYTHONUNBUFFERED=1

VOLUME ["/app/data"]
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:${PORT}/health >/dev/null || exit 1

USER mediadex

CMD ["python3", "run.py"]
