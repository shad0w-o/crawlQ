FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /crawler ./cmd/api

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=build /crawler /app/crawler
COPY migrations ./migrations
RUN adduser -D -H crawler
USER crawler

# Heroku sets PORT; 8080 is the local default
EXPOSE 8080
CMD ["/app/crawler"]
