# syntax=docker/dockerfile:1
FROM node-base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && rm -rf dist/design-book && find dist -name '*.map' -delete

FROM nginx-base AS runtime
ARG APK_PACKAGES_SHA256
RUN apk upgrade --no-cache \
    && apk info -v | LC_ALL=C sort | sha256sum | grep -Fxq "$APK_PACKAGES_SHA256  -"
COPY static.nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /srv
USER nginx
EXPOSE 8080
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
