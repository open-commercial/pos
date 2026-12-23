FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/nginx.conf
COPY /dist/pos/browser /usr/share/nginx/html