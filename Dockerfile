FROM node:22-alpine

WORKDIR /app
COPY backend ./backend
COPY web ./web

ENV PORT=8080
ENV HOST=0.0.0.0
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8080

CMD ["node", "backend/src/server.js"]
