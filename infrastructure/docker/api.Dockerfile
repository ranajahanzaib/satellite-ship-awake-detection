FROM rust:1-bookworm AS build
WORKDIR /app
COPY . .
RUN cargo build --locked --release -p wakefield-api

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/artifacts \
    && chown 65532:65532 /app/artifacts
COPY --from=build /app/target/release/wakefield-api /usr/local/bin/wakefield-api
WORKDIR /app
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["wakefield-api"]
