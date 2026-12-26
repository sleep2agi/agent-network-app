FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4
# TEST ONLY: compare shipped bytes with an exact GitHub main ancestor.
ADD --checksum=sha256:bb40750d89745395a1ca300f070ff0d972266446b2a4db6b0acb655f19236678 https://registry.npmjs.org/@sleep2agi/commhub-server/-/commhub-server-0.9.18.tgz /tmp/hub.tgz
ADD --checksum=sha256:6c3e62cbea2a73b8b59e84701de5e178ccf2907de38b1b616c57a73cf9f1d9d3 https://github.com/sleep2agi/agent-network/archive/c98508c1dca19627f8007db78d36482f7844be42.tar.gz /tmp/source.tgz
RUN mkdir /candidate /source && tar -xzf /tmp/hub.tgz -C /candidate --strip-components=1 && tar -xzf /tmp/source.tgz -C /source --strip-components=1
COPY tests/bundled-hub-provenance/probe.mjs /probe.mjs
USER bun
CMD ["bun", "/probe.mjs"]
