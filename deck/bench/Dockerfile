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
COPY deck/server.js deck/server.js
COPY deck/web deck/web
COPY deck/bench/config.json ./config.json
COPY deck/bench/fake.mjs /bench/fake.mjs
COPY deck/bench/arecord /usr/local/bin/arecord
# Git on Windows may change line ends and drops the right to run.
RUN sed -i 's/\r$//' /usr/local/bin/arecord && chmod +x /usr/local/bin/arecord
CMD ["sh", "-c", "node /bench/fake.mjs & exec node index.js"]
