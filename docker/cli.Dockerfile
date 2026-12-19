FROM rust:1-slim AS build
WORKDIR /src
COPY cli .
RUN cargo build --release --locked

FROM debian:stable-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
# The scanned folder belongs to another user than the one in the container.
ENV GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0=*
COPY --from=build /src/target/release/keyguard /usr/local/bin/keyguard
WORKDIR /scan
ENTRYPOINT ["keyguard"]
