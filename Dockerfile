# slim (glibc) statt alpine: dort läuft das von der NVIDIA-Runtime eingebundene nvidia-smi (GPU-Check für Whisper)
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
# yt-dlp (Einzeldatei, bringt Python mit) für den Rezept-Import aus Reels/Shorts; gehört dem node-User,
# damit es sich zur Laufzeit selbst aktualisieren kann (Plattformen ändern sich ständig)
ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux /opt/yt-dlp/yt-dlp
RUN chown -R node:node /opt/yt-dlp
ENV YTDLP_PATH=/opt/yt-dlp/yt-dlp
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js seed.json ./
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/api/state').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.js"]
