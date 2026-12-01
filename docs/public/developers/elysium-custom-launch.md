---
description: Prepare a Custom Launch and index finalized coins on Elysium
---

# Elysium Custom Launch

Elysium uses chain ID `99901` and native HYPE for gas. Read the [Elysium capabilities](https://api.programmable.market/v4/chains/99901/capabilities) for the current profile, fee policy and routes. Before preparing a public launch, check that `mode` is `active` and both `ready` and `publicLaunchAuthorized` are true. [Elysium readiness](https://api.programmable.market/v4/chains/99901/readiness)

## Prepare a launch

1. Use an [Elysium API key](https://programmable.market/developers/api-keys?guide=custom-hook&chainId=99901) with `custom-launch:create` and `custom-launch:read`. Set `launchWallet` to the wallet that owns the key. Send authenticated requests to `https://api.programmable.market`.
2. For the native-HYPE reference package, use `buildProtectedElysiumLaunchV1` from the immutable CLI release linked in the [versioned builder guide](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/elysium-custom-launch-api-v1.md#build-and-submit). Verify its checksums and GitHub attestations before installing.
3. Preflight the packed request at `POST /v4/chains/99901/custom-launches/preflight`, then submit the same request to `POST /v4/chains/99901/custom-launches` with an `Idempotency-Key`. Keep the exact bytes and key for retries. Save the launch ID from the response. After approval, the controller reviews and signs the prepared wallet action on Elysium.

## Index Elysium launches

The [finalized launch feed](https://api.programmable.market/v4/chains/99901/finalized-custom-launches?limit=1) is public. Store each page before passing its `nextCursor` as the next request's `cursor`. Stop when `nextCursor` is `null`. Deduplicate launches by `(chainId, router, routerLaunchId)` and identify coins by `(chainId, token)`.

Elysium settles to HyperEVM. For each launch, retain the transaction and block hashes and the two providers' observations in `finality.finalizedCheckpoint`. The agreed finalized checkpoint must cover the launch block. The [Elysium OpenAPI schema](https://raw.githubusercontent.com/programmablehq/PROGRAMMABLE/production/public/openapi/elysium-custom-launch-v1.1.2.json) defines the record and pagination fields.
