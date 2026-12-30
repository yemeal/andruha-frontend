# syntax=docker/dockerfile:1
FROM node-base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && rm -rf dist/design-book && find dist -name '*.map' -delete

FROM nginx-base AS runtime
COPY static.nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /srv
USER nginx
EXPOSE 8080
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
