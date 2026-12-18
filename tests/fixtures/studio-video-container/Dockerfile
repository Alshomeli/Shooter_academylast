FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY tests/fixtures/studio-video-worker-prototype.cjs /app/verify.cjs
COPY tests/fixtures/studio-video-container/verify-stdin.cjs /app/cli.cjs
USER node
ENTRYPOINT ["node", "/app/cli.cjs"]
