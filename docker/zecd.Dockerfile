FROM debian:stable-slim
ARG VERSION=0.11.0-rc1
ADD https://github.com/zecrocks/zecd/releases/download/v${VERSION}/zecd-${VERSION}-linux-amd64.tar.gz /tmp/zecd.tar.gz
ADD docker/zecd.sha256 /tmp/
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && cd /tmp && sha256sum -c zecd.sha256 && tar xzf zecd.tar.gz --strip-components=1 -C /usr/local/bin --wildcards '*/zecd' && rm /tmp/zecd* \
 && useradd -m zecd && mkdir /wallet && chown zecd /wallet
USER zecd
VOLUME /wallet
ENTRYPOINT ["zecd", "--datadir", "/wallet", "--network", "main", "--server", "zecrocks"]
