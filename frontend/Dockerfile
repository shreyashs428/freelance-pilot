# syntax=docker/dockerfile:1
# FreelancePilot web app: Vite build served by nginx, which also proxies /api to the backend.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Relative /api through the nginx proxy; the CSP meta tag is generated during the build.
ENV VITE_API_URL= \
    VITE_MOCK=false
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
