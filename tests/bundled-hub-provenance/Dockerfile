FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4
# TEST ONLY: compare shipped bytes with an exact GitHub main ancestor.
ADD --checksum=sha256:c2d8f986c04b265f2e05ff321b9bc148784a9930d987c2a07fc92030c04513dc https://registry.npmjs.org/@sleep2agi/commhub-server/-/commhub-server-0.9.19.tgz /tmp/hub.tgz
ADD --checksum=sha256:ab597c7d83f060c22727914c0eef9f4644fc6867d8dd3dad0e1e96d7b098f23d https://github.com/sleep2agi/agent-network/archive/06262242deb59e1fd70b64b022e8ebf108835699.tar.gz /tmp/source.tgz
RUN mkdir /candidate /source && tar -xzf /tmp/hub.tgz -C /candidate --strip-components=1 && tar -xzf /tmp/source.tgz -C /source --strip-components=1
COPY tests/bundled-hub-provenance/probe.mjs /probe.mjs
USER bun
CMD ["bun", "/probe.mjs"]
