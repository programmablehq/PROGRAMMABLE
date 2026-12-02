---
description: Custom Launch requirements, API access, request handling and wallet signing
---

# Custom Launch API

Custom Launch deploys your token, hook and supporting contracts through the Programmable Launch Stamp Router. The API checks the deployment request and prepares a transaction. The controller wallet reviews, signs and sends it.

Start with [Launch through the API](custom-launch-quickstart.md) for new Robinhood projects. The [Custom Launch Plan guide](https://api.programmable.market/v4/chains/4663/custom-launch-contract/guide.md) contains the live schema and agent instructions. The [versioned reference](https://raw.githubusercontent.com/programmablehq/PROGRAMMABLE/production/public/developers/custom-launch-api-v1.md) and profile-based V4 details below remain for existing launch history and recovery.

For a new project on another network, use its own guide: [Ethereum](#ethereum-custom), [Base](base-custom-launch.md) or [HyperEVM](hyperevm-custom-launch.md). Their current schemas and deployment bindings are separate from the Robinhood history below.

## Choose the request interface

New Robinhood launches use the open Custom Launch Plan. Read `GET /v4/chains/4663/custom-launch-capabilities` and require `availability.operations.create.state: "active"` before creating one. Its schema and agent instructions are published under `/v4/chains/4663/custom-launch-contract/`.

Historical profile-based integrations used the following layouts. Their records and wallet recovery remain available:

| Contract layout | API |
| --- | --- |
| Separate token and hook addresses | V4 |
| One contract acts as both token and hook | MultiRole V2 |

Read [discovery](https://programmable.market/.well-known/programmable.json) before building. Use the schema and verified client release advertised for the selected API. V4 and MultiRole have different request formats and funding rules.

MultiRole publishes its context, readiness, guide and client through `GET /v4/chains/4663/multi-role-custom-launches/capabilities`. Require a complete `context` and `readiness.status: "ready"`. Its automatic economic verifier accepts the exact Native20 reference contracts and supported constructor configuration. Different source or economic behavior can require additional verification. An `evidence_required` result does not authorize a wallet transaction.

## Robinhood Chain V4.1 history and recovery

Fresh requests through `POST /v4/chains/4663/custom-launches/preflight` and `POST /v4/chains/4663/custom-launches` are retired. Existing launch reads and exact create replays remain available. For a new launch, use the Custom Launch Plan guide linked above.

Robinhood Chain uses chain ID `4663` and network identifier `eip155:4663`. Historical V4 clients required both `customLaunchApi.versions.v4` and the matching `chains[]` entry in discovery to report:

```json
{
  "publicAuthorization": true,
  "publicWrites": true,
  "releaseReady": true
}
```

Stop if a value is false or missing. An API key cannot enable an unavailable release. Install the compatible client from its immutable release and verify its checksum before use.

The following reads need no API key:

| Route | Purpose |
| --- | --- |
| `GET /v4/chains/4663/capabilities` | Request format, limits and supported client |
| `GET /v4/chains/4663/launch-guide` | Scenarios and next steps |
| `GET /v4/chains/4663/launch-coverage` | Supported contract layouts and verification requirements |

The coverage report separates what the request format can represent from what the server can verify. For example, `tokenAndHookMayShareAddress: false` describes the separate-contract V4 profile; shared token/hook projects use MultiRole. V4 profile 4.1 describes one native ETH/token pool. Multiple pools, projects without a pool and other settlement models need the support reported for that architecture.

Coverage always reports `requestAuthorized: false`. Run preflight for the exact project before creating a launch. A missing report or unknown report version is not a reason to rotate a key or assume support.

## Credentials and permissions

Create or reuse a suitable key in the [API-key manager](https://programmable.market/developers/api-keys). The key needs the selected chain grant and the scope for each operation:

| Scope | Operations |
| --- | --- |
| `custom-launch:create` | Preflight and create |
| `custom-launch:read` | List, status and wallet handoff reads |

A wallet key's bound address must match the request controller. A read-only key cannot preflight or create a launch. A module-contribution key does not grant Custom Launch access.

Partner roots and bounded subkeys follow `customLaunchApi.partnerCredentials`. A partner root sees every launch attributed to that partner. A subkey sees only its own stable lineage. Rotation preserves that lineage for the replacement credential and revokes the old key; a newly issued subkey starts a separate lineage. Partner credentials still require the selected controller to sign the transaction.

Keep the key in an encrypted secret store and provide it to the client as `PROGRAMMABLE_API_KEY`. Send `Authorization: Bearer` only to `https://api.programmable.market`. Keep the key out of source files, logs, screenshots and messages. The CLI never signs or broadcasts a wallet transaction.

## Existing-project integration

Inspect the project's source before choosing a profile or packing a request:

1. Pin the source repository and exact commit containing every submitted source file and dependency.
2. Preserve the exact compiler version, Standard JSON inputs, ABI, creation and runtime bytecode, libraries and constructor values. Include source contents in the build inputs; source URLs alone are insufficient.
3. Map the contracts and their address dependencies. Declare the hook permissions, pool, funding, reserves, liquidity ownership and withdrawal rules.
4. Add the required token metadata and project links. Follow the selected schema's image rules: V4 accepts PNG or single-frame GIF.
5. Create `programmable-launch.config.json` using that profile's schema. Let the packer derive hashes, salts, predicted addresses and request bytes. Do not enter derived hashes by hand.

The `verificationBundle` binds the submitted source and build to the deployment. `agentAttestation` records checks actually run; it does not establish an audit or platform approval.

Remote preflight checks the packed request before creation. It consumes the authenticated request rate budget but no launch-creation quota, allocates no nonce and persists no launch. Read `launchEligibility`, findings and remediation before proceeding. The server makes the authorization decision after submission and the required transaction simulation.

For `action_required`, follow the returned repair instructions, rebuild and submit a new immutable request when required. It is not a wallet action. Wider key permissions cannot repair source code or supply missing verification. Discovery's `customLaunchApi.agentIntegration` provides the matching remediation catalog. The selected profile determines which verification is required.

## Fees, funding and liquidity

New approvals on Ethereum, Robinhood, Base, HyperEVM and Elysium require **30 bps (0.3%)** for Programmable on every buy and sell through the launch pool, including the initial buy. Read [Ethereum capabilities](https://api.programmable.market/v3/capabilities) or [Robinhood Custom Launch capabilities](https://api.programmable.market/v4/chains/4663/custom-launch-capabilities) before building. Implement the complete returned `automaticPlatformFees` policy, including the selected chain, team wallet, and router address and runtime hash where supplied. Project fees are additional and cannot reduce or disable the platform share. The reviewer records passing checks against your exact submitted contracts before approving.

When `programmable.automatic-platform-fees.v2` is active, Ethereum and Base send the platform share as ETH to `teamWallet`; HyperEVM and Elysium send HYPE. Robinhood uses the published router, which pays 20% as ETH to that wallet and reserves 80% for bounded V4 purchases delivered there. The additional opening surcharge follows the same route. Creator fees retain separate accounting. For a gross native trade of 1 ETH, the normal platform share is 0.003 ETH. The submitted pool contracts must enforce the selected policy; a website routing surcharge alone is insufficient.

The [earlier Ethereum Native30 reference source and compiler inputs](https://github.com/programmablehq/PROGRAMMABLE/tree/production/packages/launch/contracts/ethereum-native30-v3) bind Ethereum and its PoolManager, round up per trade and accrue backed native claims to their original fixed recipient. These sources describe that earlier fee mechanism. For a new submission, use source and configuration matching the current capability policy, or provide equivalent exact-source fee evidence. Older Native20 and Native30 deployments and unchanged request retries keep their recorded rates and recipients. The [fee-version reference](../reference/fee-versions.md) distinguishes these routes.

For Ethereum profile 3.6, the default website trading route rounds its platform fee down once per swap. The recognized Native30 pool-fee mechanism rounds up per trade and can replace the routed fee only after the server verifies the exact hook and vault runtime and actual accrual. A custom fee transfer or a review approval alone does not grant that waiver. Read the live `programmableTradeFeePolicy` and settle the collection path before relying on a zero additional routed fee.

Set creator buy and sell fees explicitly. Zero creator fees produce no Creator Rewards from those trades. Historical Ethereum contracts retain their own fee policy.

For V4 profile 4.1, the `fundingPlan` records the native allocations and agreed limits in `maxLaunchValueWei` and `maxGasCostWei`. A funded launch requires an atomic initial buy worth at least USD 1 at the server's reference rate, with positive minimum token output to the launch wallet. Read `GET /v4/chains/4663/initial-buy-quote` before packing. Count the initial buy once in transaction value and budget gas separately. Confirm any increase in the amount or budget with the wallet owner before repacking.

Calling `PoolManager.initialize` sets the pool's starting price; it does not add liquidity. An ordinary pool needs a funded liquidity position. A project starting with zero classical LP needs contracts that hold inventory or implement custom accounting, including a working sell or redemption path. Trading volume cannot create initial liquidity from nothing.

Generic fee claiming and buyback management are outside the launch scopes. An arbitrary hook is not automatically claimable; the reserved `fees:claim` and `buybacks:manage` scopes remain disabled.

## Submit safely

Create returns HTTP `202` for a new request or `200` for an exact idempotent replay. Save the original request bytes, `Idempotency-Key` and response. After a timeout, `429` or explicitly retryable `503`, retry the same operation with those exact bytes and key. Honor `Retry-After`. Repacking can change the request and must not be used to recover an uncertain submission.

`TX_SIMULATION_PENDING` with `launchEligibility.deployable: true` means creation performs the remaining transaction simulation. It does not indicate a failed API key or a completed launch. The response `requestHash` is the server's canonical digest, separate from the CLI receipt's SHA-256 of the request file.

## Lifecycle and wallet handoff

Poll the returned launch's single-resource route, `GET /v4/chains/4663/custom-launches/{launchId}`. For V4 CLI output, use `resource.launchId`; the support `requestId` is a different identifier. The detail response provides the current result and wallet handoff.

| V4 status | What to do |
| --- | --- |
| `received`, `validating` | Wait while the server checks the request. |
| `action_required` | Follow the returned remediation. This is not a wallet action. |
| `authorized`, `awaiting_wallet_signature`, `wallet_action_required` | Open the current handoff and review the exact wallet transaction. |
| `submitted` | Wait for chain confirmation. |
| `sequencer_soft_confirmed` | Wait; sequencer confirmation can still be reversed. |
| `ethereum_posted` | Wait for the configured Ethereum finality. |
| `finalized` | The launch satisfies the published finality policy. |
| `failed` | Read the failure before preparing another request. |

Use the response's `walletHandoffUrl` before `expiresAt`. Check chain `4663`, controller, Router address, calldata and value in the wallet. After expiry, fetch the current status and check for an existing transaction before preparing a replacement. Keep signing and broadcast as explicit wallet actions.

MultiRole uses its returned `statusUrl` and its own client's status and finality commands. Preserve the original launch ID and context when recovering a request.

## Exact-source status

Source verification starts after `finalized`. The server reports `queued`, `retrying`, `exact_match` or `needs_attention`; every required component must reach `exact_match` before the project is described as source verified. A provider result alone is insufficient. Explorer retries or failures do not change launch finality.

Finalized launches become eligible for Explore and the connected wallet's Profile as discovery refreshes. Source verification, indexing and trading support have separate results. A launch stamp records deployment provenance; it is not an audit or a guarantee of liquidity or safety.

## Ethereum Custom

Ethereum Mainnet uses V3 with chain ID `1`. Before packing, read `profile.profileVersion` from [Ethereum capabilities](https://api.programmable.market/v3/capabilities). For a new request, require `profile.productionLaunchAuthorized` to be true and the selected version to appear in `requestProfiles.freshSubmissionExactVersions`. Use the [3.6.0 request schema](https://raw.githubusercontent.com/programmablehq/PROGRAMMABLE/production/public/openapi/custom-launch-v3.6.3.json) for profile `3.6.0` and the [3.3.0 request schema](https://raw.githubusercontent.com/programmablehq/PROGRAMMABLE/production/public/openapi/custom-launch-v3.json) for profile `3.3.0`.

Existing V1 and V2 requests can still be read. New requests to those versions return non-retryable `409 CUSTOM_LAUNCH_V1_READ_ONLY` or `409 CUSTOM_LAUNCH_V2_READ_ONLY`.

V3 `prepared` means the artifact exists but there is no wallet transaction to sign. `authorized` supplies the wallet transaction after the required server checks. EIP-3009 funding has a separate funding-signature step before the Router transaction. Neither action can be performed by an API key.

## Errors and support

Use `/readyz` to monitor the whole service. During a partial outage it can return HTTP `503` while individual networks are ready. Check the selected network before starting a new launch. [Ethereum readiness](https://api.programmable.market/v3/readiness) · [Chain readiness checks](custom-launch-quickstart.md#check-chain-readiness)

| Response | Next step |
| --- | --- |
| `401 UNAUTHENTICATED` | Check that the intended key is present, active and unexpired. |
| `403 INSUFFICIENT_SCOPE` | Use a key with the scope for this operation. |
| `403 CHAIN_NOT_ALLOWED` | Check the key's grant for the intended chain. |
| `WALLET_BINDING_MISMATCH` | Match the controller to the key's wallet binding. |
| Detail `404 NOT_FOUND` | Check the launch ID, API version, chain and credential lineage. |
| `409 IDEMPOTENCY_CONFLICT` | Recover the request already bound to that key. Use a new idempotency key only for a deliberate new request. |
| `503 PLAN_OPERATION_DISABLED` | Check the selected operation in capabilities. A new key does not enable it. |
| `422` or `evidence_required` | Follow the reported source, funding or verification requirement. |
| `429` or explicitly retryable `503` | Honor `Retry-After` and preserve the original request bytes. |
| Expired permit | Check the existing request and transaction before preparing a replacement. |

For support, include the request path, UTC time and HTTP status when available. For a JSON error, copy `error.requestId` or the `X-Request-Id` response header and include the error code. For an empty HTTP `503`, copy the `Fly-Request-Id` response header when present.

Include the existing launch ID if you have it. Keep the original request bytes and idempotency key for recovery. Never send an API key or wallet secret.
