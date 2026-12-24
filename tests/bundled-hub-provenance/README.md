# Published Hub package byte provenance (#894)

The offline Docker test compares 711 files from @sleep2agi/commhub-server
0.9.17 with the server tree at `472b16b682596c252fb43a37ecd9696522df8064`.
The release process adds a 712th file, `build-info.json`. The test verifies
its exact digest, commit and clean build flag. It also checks that modified,
missing, extra and substituted files, symlinks and altered metadata fail.

```sh
sg docker -c 'docker build -t anet-hub-provenance:894 -f tests/bundled-hub-provenance/Dockerfile .'
sg docker -c 'docker run --rm --network none anet-hub-provenance:894'
```

The test checks package contents. Publisher identity, the compiled binary
and runtime compatibility require separate checks. The release tag points
to the verified main ancestor as of 2026-12-24. Repeat both the ancestry
check and the exact source check when changing the pin.

The Dockerfile pins the runtime and source archives. Run the disposable
container offline without credentials, mounted profiles or published ports.
