# The reel render service (docs/reels-plan.md): ContentSkills' pipeline (MIT,
# see NOTICE) with our small HTTP server in front. The system packages and the
# pipeline setup follow ContentSkills' own packages/worker-render/Dockerfile;
# it runs as a plain user with Chrome's own sandbox on (checked at start).
# Build from this folder: docker build -t reel-render render/
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git git-lfs unzip ffmpeg espeak-ng build-essential pkg-config \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 \
      libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 fonts-liberation \
      libegl1 libgl1 libgl1-mesa-dri libglx-mesa0 libosmesa6 xvfb xauth util-linux procps \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
# ContentSkills, pinned to the commit the trial rendered with, with its theme art (Git LFS).
ARG CS_COMMIT=d94098943ba22945cf359ba23eff5d79f8f2d6d1
RUN useradd --create-home worker \
    && git clone --filter=blob:none https://github.com/blotato/contentskills /tmp/cs \
    && cd /tmp/cs && git checkout --quiet $CS_COMMIT && git lfs install --local && git lfs pull --include="library/**" \
    && mkdir -p /home/worker/pipeline/docs /home/worker/pipeline/skills/personal-brand-os \
    && cp -a LICENSE library pipeline templates settings style dashboard /home/worker/pipeline/ \
    && cp -a docs/readme /home/worker/pipeline/docs/ && cp -a skills/personal-brand-os/scripts /home/worker/pipeline/skills/personal-brand-os/ \
    && chown -R worker /home/worker/pipeline && rm -rf /tmp/cs
USER worker
WORKDIR /home/worker
RUN cd pipeline && printf '{"name":"contentskills-pipeline","private":true,"type":"module"}\n' > package.json \
    && node pipeline/setup.mjs \
    && echo "$(find /home/worker/pipeline/.tools/browser -name chrome-headless-shell -type f | head -1)" > /home/worker/chrome-bin
COPY --chown=worker chrome-wrapper.sh start.sh plan.mjs film.mjs check.mjs look.mjs sources.mjs server.mjs NOTICE /home/worker/render/
COPY --chown=worker sources /home/worker/render/sources
RUN chmod +x /home/worker/render/chrome-wrapper.sh /home/worker/render/start.sh
ENV CHROME_PATH=/home/worker/render/chrome-wrapper.sh PIPELINE_DIR=/home/worker/pipeline PORT=8080
EXPOSE 8080
CMD ["/home/worker/render/start.sh"]
