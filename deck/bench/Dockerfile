FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# Without scripts: the only one downloads an ffmpeg that the bench does not use.
RUN npm ci --omit=dev --ignore-scripts
COPY index.js ./
COPY server server
COPY web web
COPY plugins plugins
COPY deck/*.js deck/package.json deck/
COPY deck/web deck/web
COPY deck/bench/config.json ./config.json
COPY deck/bench/fake.mjs deck/bench/mpx.mjs deck/bench/fake-net.cjs /bench/
COPY deck/bench/arecord /usr/local/bin/arecord
# Git on Windows may change line ends and drops the right to run.
RUN sed -i 's/\r$//' /usr/local/bin/arecord && chmod +x /usr/local/bin/arecord
ENV NODE_OPTIONS="--require /bench/fake-net.cjs" DECK_COVERS="http://127.0.0.1:9000"
CMD ["sh", "-c", "node /bench/fake.mjs & exec node index.js"]
