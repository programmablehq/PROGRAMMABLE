# Developers

Use the guide for your task and network: Ethereum Mainnet (`1`), Robinhood Chain (`4663`), Base (`8453`), HyperEVM (`999`) or Elysium (`99901`). Base, HyperEVM and Elysium support Custom Launch; Module Mode remains on Ethereum and Robinhood.

| Task | Guide |
| --- | --- |
| Launch your own contracts | [Custom Launch quickstart](custom-launch-quickstart.md) |
| Install and verify the launch CLI | [macOS and Linux](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-api-v1.md#posix-shell) · [Windows PowerShell](https://github.com/programmablehq/PROGRAMMABLE/blob/production/public/developers/custom-launch-api-v1.md#windows-powershell) |
| Launch on Base, HyperEVM or Elysium | [Base](base-custom-launch.md) · [HyperEVM](hyperevm-custom-launch.md) · [Elysium](elysium-custom-launch.md) |
| Check request fields and errors | [Custom Launch API](custom-launch.md) |
| Add coins to a terminal, wallet or explorer | [Index launches](indexing.md) |
| Find schemas, ABIs and client releases | [API reference](machine-readable.md) |

## Access

Custom Launch uses an API key for preparation and status requests. Your wallet signs the prepared transactions. Check the current capabilities for your network and project before building; key permissions and operation availability are separate.

Launch indexing does not need a launch API key. Use the chain and token address as the coin's identity and verify it against the correct launch source. Missing optional metadata or market data should not hide a verified coin.
