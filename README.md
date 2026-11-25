# Einkauf

Einkaufsliste zum Abhaken (eine HTML-Datei, Häkchen werden im Browser gespeichert).

## Docker

```sh
docker run -d --name einkauf -p 8080:80 registry.example.com/you/einkauf:latest
```

Dann http://localhost:8080 öffnen.

Selbst bauen:

```sh
docker build -t registry.example.com/you/einkauf:latest .
docker push registry.example.com/you/einkauf:latest
```
