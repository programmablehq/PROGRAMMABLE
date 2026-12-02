---
description: Choose your network, prepare a Custom Launch through the API and sign with your wallet
---

# Launch through the API

Choose the guide for your network. Each uses an API key for preparation and status, review of the submitted contracts, and a controller wallet for signing.

| Network | Launch guide |
| --- | --- |
| Ethereum Mainnet · `1` | [Ethereum Custom Launch](custom-launch.md#ethereum-custom) |
| Robinhood Chain · `4663` | [Custom Launch Plans](#robinhood-custom-launch-plans) |
| Base · `8453` | [Base Custom Launch](base-custom-launch.md) |
| HyperEVM · `999` | [HyperEVM Custom Launch](hyperevm-custom-launch.md) |
| Elysium · `99901` | [Elysium Custom Launch](elysium-custom-launch.md) |

Check the chosen network's live capabilities before preparing a request. Request schemas, deployment bindings, gas currency and finality rules are specific to that network.

## Submit with the launch CLI

On Ethereum, Base, HyperEVM and Elysium, set `chainId` in `programmable-launch.config.json` before packing. The CLI reads the submission network from the packed request. Print its chain ID and check it against the table above before you submit. Both installers check the release checksum and its GitHub attestation. [Install and verify CLI 4.4.3](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-api-v1.md#install-the-public-cli) · [Windows PowerShell](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-api-v1.md#windows-powershell)

```sh
programmable-launch pack --config programmable-launch.config.json --output launch.json
node -p "require('./launch.json').chainId"
programmable-launch validate launch.json --config programmable-launch.config.json --remote
programmable-launch submit launch.json --config programmable-launch.config.json
```

Save the returned launch ID. For Ethereum, run `programmable-launch status <launch-id>`. For Base, HyperEVM or Elysium, add `--chain-id 8453`, `--chain-id 999` or `--chain-id 99901` respectively.

During Ethereum review, a single status read shows `resource.manualReview`. In CLI 4.4.3, a watch can keep waiting when the controller needs to start an approved launch. Start it when ready, then watch for the wallet handoff. [Check an Ethereum review from the CLI](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-recovery-v1.md#checking-an-ethereum-review-from-the-cli)

For a new Robinhood launch, use the Plan API below. To look up an existing request created with the older Robinhood CLI, run `programmable-launch status <launch-id> --api-version 4 --chain-id 4663`.

## Robinhood Custom Launch Plans

New Robinhood Custom Launches use the [Custom Launch Plan guide](https://api.programmable.market/v4/chains/4663/custom-launch-contract/guide.md). Your agent prepares the plan through the API. Your controller wallet reviews and signs the prepared transaction.

1. Read the [live capabilities](https://api.programmable.market/v4/chains/4663/custom-launch-capabilities). Require `availability.operations.create.state: "active"`, then read the [manifest](https://api.programmable.market/v4/chains/4663/custom-launch-contract/manifest.json) and [agent setup](https://api.programmable.market/v4/chains/4663/custom-launch-contract/agent-setup.json) for the current schema and binding.
2. [Create an API key](https://programmable.market/developers/api-keys) for Robinhood Chain with `custom-launch:create` and `custom-launch:read`. Give it to your agent through a secret store. Send it only to `https://api.programmable.market`; it cannot sign for your wallet.
3. For a new open plan, set `admissionPolicy` to `programmable.custom-launch-policy.provenance.v1`, `feeObligations` to `[]`, and `publication.visibility` to `listed`. The guide has complete examples. Use your own contracts and liquidity model, with the required 0.3% platform share on pool buys and sells, including the initial buy. Implement the complete `automaticPlatformFees` policy returned by live capabilities, including its team wallet and published Robinhood router and runtime hash. [Fees and liquidity](custom-launch.md#fees-funding-and-liquidity) explains the payout requirements. Document project fees and all owner controls for review. The launch stamp records provenance; it does not certify their safety or economics.
4. Preflight the exact request through `POST /v4/chains/4663/custom-launch-plans:preflight`. Resolve any binding or execution findings, then create through `POST /v4/chains/4663/custom-launch-plans` using the same packed bytes and an `Idempotency-Key`. If the result is uncertain, recover or retry with those exact bytes and key.
5. Open the returned launch in [Your launches](https://programmable.market/developers/api-keys?view=history) with its controller wallet. Keep that link through review, signing and confirmation. After approval, the open page prepares the launch automatically; choose **Sign and launch** when ready. Check the network, destination and value in your wallet before confirming. The page tracks the transaction and opens the coin after finality and public indexing.

The earlier `/v4/chains/4663/custom-launches` profile is retained for existing launch history and recovery. It does not accept new requests. Ethereum Mainnet has a [separate V3 guide](custom-launch.md#ethereum-custom).

Preflight also provides preparation hints for review. On Ethereum, read `reviewReadiness.preparation`; on Robinhood, read the `programmable.review_preparation` entry in `assurance.claims`. These point to old router or platform-fee constants, zero initial-buy amounts, missing buy evidence and declared liquidity gaps. Confirm the relevant code path, fix the mismatch and repack, or provide evidence for your custom implementation. A hint is not an automatic rejection, and declared funding is not proof that a purchase ran.

In the review console, a passed fork check means the saved buy, sell and platform-fee scenario passed for that exact version and chain. Manual approval opens the 24-hour launch window. The team's wallet still signs the launch; production trading and external terminal support are checked separately.

New approval requires passing buy and sell checks proving that the pool collects the platform’s 0.3%. The checks must match the exact submitted contracts; a website-only surcharge does not satisfy this requirement. See [Fees and liquidity](custom-launch.md#fees-funding-and-liquidity) for the current fee requirements.

## Artwork and public links

Provide the coin's real image and public project links in the launch package. For Robinhood, use `publication.name`, `publication.symbol`, `publication.imageUrl` and at least one URL in `publication.links`. For Ethereum, `projectMetadata.presentation` requires an image, a website and an X profile. Keep these values in the same packed request you submit for review.

Use a stable image URL that serves PNG, JPEG, WebP or GIF bytes with the matching image content type. A page returning HTTP 200 with HTML is not a valid logo. Check the live capabilities' `publicationPolicy` and run preflight before submitting. A permanent image error needs a corrected URL and newly packed bytes; a temporary image-host outage can retry the same request.

The approved artwork and links are kept with the exact chain and launch identity and used by Explore and the coin page once the launch is indexed. Market data from an external provider is separate. Existing signed requests and transactions are not rewritten to change their display data.

## One link from review to launch

Ethereum and Robinhood launch pages show **Review → Launch → Complete**. Use **Copy launch link** to return to the same request. Contract details, findings and review messages remain under **Details and review**.

### Find a saved launch

If your launch link cannot find the request, open [Your launches](https://programmable.market/developers/api-keys?view=history) with the wallet that submitted it. Select the original chain and open the saved entry. Keep the original launch ID and any transaction hash from your wallet.

If the website is unavailable, check a CLI submission with the [status command for your network](#submit-with-the-launch-cli). For a Robinhood Custom Launch Plan, send a `GET` to its original `resumeUrl` on `api.programmable.market` with your `custom-launch:read` API key and the header `Programmable-Launch-Response-Version: 1.2`.

### Check chain readiness

Base, HyperEVM and Elysium offer a public readiness check without an API key. New public launches require both `ready: true` and `publicLaunchAuthorized: true`. Check those fields even when `mode` is `active`. [Base readiness](https://api.programmable.market/v4/chains/8453/readiness) · [HyperEVM readiness](https://api.programmable.market/v4/chains/999/readiness) · [Elysium readiness](https://api.programmable.market/v4/chains/99901/readiness)

On Robinhood, the capabilities endpoint can return HTTP `200` while new plans are disabled. Wait for `availability.operations.create.state` to be `active` before starting a new plan. When `availability.operations.read.state` is `active`, you can still read a saved plan using its original `resumeUrl` and your existing API key. [Robinhood capabilities](https://api.programmable.market/v4/chains/4663/custom-launch-capabilities)

If readiness returns HTTP 503, pause new submissions and recheck with backoff. For an existing submission, keep following its original launch ID through the status command above. If submission timed out before returning an ID, keep the original packed bytes and idempotency key for the retry. If you already signed, save the transaction hash and check the original transaction before signing again.

### Review and signing

While `manualReview.state` is `pending`, `manualReview.reviewDueAt` gives the 24-hour review target. If that time passes, keep the original launch ID. The application stays open. After approval, use `manualReview.expiresAt` for the wallet signing deadline. [Review timing and recovery](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-recovery-v1.md#approval-windows)

Automatic preparation requires the submitting wallet to be connected and signed in on the open launch page. It does not sign or broadcast. Temporary preparation failures retry up to three times, honoring the server's `Retry-After`; authentication, approval and validation failures need the indicated action. The 24-hour window still starts at manual approval.

If your Ethereum approval expires before you sign, keep the original launch link with `chainId=1`. Share the launch ID and your intended signing time in UTC with support. An eligible request can receive a new 24-hour approval for the same build. After approval, open the original link with the submitting wallet to continue.

After signing, the page saves the transaction hash and follows confirmation automatically. If a Robinhood wallet loses its response, the page searches for the matching original transaction. **I already sent it** provides manual recovery when the wallet or RPC cannot supply that transaction. Do not send another transaction to resolve an unknown result.

API-only bots continue using the published owner start and polling endpoints. The website's automatic preparation does not change the API request schema, approval policy or signing permissions.
