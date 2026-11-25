FROM nginx:1.27-alpine
COPY einkauf.html /usr/share/nginx/html/index.html
EXPOSE 80
