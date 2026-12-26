# Bundled Hub V2 candidate contract (#894)

The check runs in an isolated container.

This Bun-only probe imports a container-absolute candidate path and is excluded
from the Expo app's TypeScript build. It remains executed by its own Docker CI
gate; app type checking and the probe assertions must both pass independently.

```sh
sg docker -c 'docker build -t anet-bundled-hub-contract:test -f tests/bundled-hub-v2-contract/Dockerfile .'
sg docker -c 'docker run --rm --network none anet-bundled-hub-contract:test'
```

The Dockerfile pins Bun by digest, downloads Hub 0.9.18 and verifies
its tarball SHA256 before extraction. The probe also checks npm SHA512 against
the product lock. The non-root offline probe checks
V1 argv, precise missing-consent refusal, exact V2 argv (unsafe opt-in is a
**valueless** CLI switch), and the necessary launch-proof source contract.
Five source files, including the installer control plane, match main
ancestor `c98508c1dca19627f8007db78d36482f7844be42`. The probe checks their
SHA256 digests. The separate `tests/bundled-hub-provenance` test checks all
shipped files, including the generated release metadata.

The sidecar dependency, npm lock and Rust supervisor must agree. Native
acceptance covers first start, migration from the previous factory Hub,
rollback, daemon compatibility, runtime selection and install receipts.
