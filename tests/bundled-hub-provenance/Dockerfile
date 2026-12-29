FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4
# TEST ONLY: compare shipped bytes with an exact GitHub main ancestor.
ADD --checksum=sha256:1c08791bbae4f84dce4f7689b0c57976204b289a613b9acf20707cdce435c363 https://registry.npmjs.org/@sleep2agi/commhub-server/-/commhub-server-0.9.22.tgz /tmp/hub.tgz
ADD --checksum=sha256:ca93bc2427580ddf88f0c7c16701c5f9913d18e1d6492a39ed760ca4480073d9 https://github.com/sleep2agi/agent-network/archive/6681fb30a8d8c763953b58fb949942f9b1ab84c3.tar.gz /tmp/source.tgz
RUN mkdir /candidate /source && tar -xzf /tmp/hub.tgz -C /candidate --strip-components=1 && tar -xzf /tmp/source.tgz -C /source --strip-components=1
COPY tests/bundled-hub-provenance/probe.mjs /probe.mjs
USER bun
CMD ["bun", "/probe.mjs"]
