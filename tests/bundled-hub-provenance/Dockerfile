FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4
# TEST ONLY: compare shipped bytes with an exact GitHub main ancestor.
ADD --checksum=sha256:233bed1a3a7418efbb9e73dae005ae6dee88e95f793abd6ba751ef22401b6611 https://registry.npmjs.org/@sleep2agi/commhub-server/-/commhub-server-0.9.20.tgz /tmp/hub.tgz
ADD --checksum=sha256:4756cdd3a8661e4b1746680b86bd58d7f627e73425a1a27aa7b60c2afd85cffb https://github.com/sleep2agi/agent-network/archive/bb83b68ce9c132decab43cf6d45cb19bd3b4e549.tar.gz /tmp/source.tgz
RUN mkdir /candidate /source && tar -xzf /tmp/hub.tgz -C /candidate --strip-components=1 && tar -xzf /tmp/source.tgz -C /source --strip-components=1
COPY tests/bundled-hub-provenance/probe.mjs /probe.mjs
USER bun
CMD ["bun", "/probe.mjs"]
