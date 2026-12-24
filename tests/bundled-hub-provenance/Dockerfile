FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4
# TEST ONLY: compare shipped bytes with an exact GitHub main ancestor.
ADD --checksum=sha256:9b0750e6778f20d7099c944d7da1300a58215ac08b4bd7699208a4533da790a2 https://registry.npmjs.org/@sleep2agi/commhub-server/-/commhub-server-0.9.17.tgz /tmp/hub.tgz
ADD --checksum=sha256:1403df1f5fa5620598cd63c5011c5675feaa9143627bf7508019f8d98ff9206e https://github.com/sleep2agi/agent-network/archive/472b16b682596c252fb43a37ecd9696522df8064.tar.gz /tmp/source.tgz
RUN mkdir /candidate /source && tar -xzf /tmp/hub.tgz -C /candidate --strip-components=1 && tar -xzf /tmp/source.tgz -C /source --strip-components=1
COPY tests/bundled-hub-provenance/probe.mjs /probe.mjs
USER bun
CMD ["bun", "/probe.mjs"]
