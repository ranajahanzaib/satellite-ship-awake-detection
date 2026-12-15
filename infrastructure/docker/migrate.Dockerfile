FROM rust:1.93-bookworm AS build

RUN cargo install sqlx-cli --version 0.8.6 --locked \
    --no-default-features --features rustls,postgres

FROM debian:bookworm-slim
COPY --from=build /usr/local/cargo/bin/sqlx /usr/local/bin/sqlx
COPY migrations /migrations
USER 65534:65534
ENTRYPOINT ["sqlx", "migrate", "run", "--source", "/migrations"]
