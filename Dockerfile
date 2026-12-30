# Static build of the PWA, served by nginx. VITE_* values are public: they ship in the bundle.
FROM node:22.14-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_APPWRITE_ENDPOINT
ARG VITE_APPWRITE_PROJECT_ID
ARG VITE_APPWRITE_DBID
ARG VITE_APPWRITE_FOODENTRIESID
ARG VITE_APPWRITE_USERSETTINGSID
ARG VITE_APPWRITE_SHAREDDAYSID
ARG VITE_APPWRITE_EXERCISEENTRIESID
ARG VITE_APPWRITE_REGULARITEMSID
ARG VITE_APPWRITE_NUTRITIONFUNCTIONID
RUN npm run build

FROM nginx:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
