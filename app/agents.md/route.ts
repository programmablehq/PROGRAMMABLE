import { PROGRAMMABLE_AGENT_ENTRY } from "@/lib/agent-connection";

export const dynamic = "force-static";

export function GET() {
  const entry = PROGRAMMABLE_AGENT_ENTRY;
  const { customLaunch, customLaunchPlan } = entry.workflows;
  const networks = [
    ["Ethereum Mainnet", customLaunch.ethereum],
    ["Robinhood Chain", customLaunchPlan],
    ["Base", customLaunch.base],
    ["HyperEVM", customLaunch.hyperevm],
    ["Elysium", customLaunch.elysium],
  ] as const;
  const networkRows = networks.map(([name, workflow]) => {
    const checks = [`[Capabilities](${workflow.capabilities})`];
    if ("readiness" in workflow) checks.push(`[Readiness](${workflow.readiness})`);
    return `| ${name} (${workflow.chainId}) | [Launch guide](${workflow.guide}) | ${checks.join(" · ")} |`;
  });
  const content = [
    "# Programmable agent guide",
    "Submit your own smart contracts through the Programmable Custom Contracts API.",
    `Machine-readable entry point: ${entry.discoveryUrl}\nCurrent release contracts: ${entry.releaseDiscoveryUrl}\nAll documentation: https://programmable.market/llms.txt\nFull documentation: https://programmable.market/llms-full.txt`,
    "## Connect",
    "A connection file uses schema programmable.agent-connection.v1. Read credential.value privately into PROGRAMMABLE_API_KEY; do not print it. Use Authorization: Bearer $PROGRAMMABLE_API_KEY only on https://api.programmable.market. Read guideUrl and discoveryUrl without credentials. The key itself is an opaque credential, not an encoded manual. Its presence does not prove that any particular operation is authorized.",
    "New Custom Launch Plan keys grant custom-launch:create and custom-launch:read. There is no public API for submitting modules. Existing keys keep their original scopes, wallet binding, expiry and chain restrictions. A scope error is not a reason to rotate or broaden a key automatically. Launch history can include requests from other keys and linked wallets in the same account; the key is not isolated to one project. Its saved chain restrictions still apply. The key cannot sign transactions, move funds or change fee recipients.",
    "## Custom Launch networks",
    ["| Network (chain ID) | Workflow | Live checks |", "| --- | --- | --- |", ...networkRows].join("\n"),
    "On Ethereum, read `profile.profileVersion` and require `profile.productionLaunchAuthorized` to be true. On Robinhood, check that `availability.operations.create.state` is `active` for Custom Launch Plans.",
    "On Base, HyperEVM and Elysium, check the selected network’s readiness before preparing a request. It must return `mode` set to `active`, `ready` set to true and `publicLaunchAuthorized` set to true. If creation is unavailable, report the reason for the selected network.",
    "## API access in the website",
    `Connect the controller wallet at ${entry.website.apiKeys} to manage access. Find existing requests at ${entry.website.launchHistory}.`,
    "## New Robinhood Custom Launch Plans",
    `Use the [Plan guide](${customLaunchPlan.guide}) for the current schema. Bind the [manifest](${customLaunchPlan.manifest}) and read the [agent setup](${customLaunchPlan.setup}) before packing. See the [quickstart](https://programmable.market/docs/developers/custom-launch-quickstart) and the [OpenAPI reference](${customLaunchPlan.openApi}) for request details.`,
    `Open the returned plan in [Your Robinhood launches](${entry.website.customLaunchHandoff}) with its controller wallet to review actions awaiting a signature.`,
    "For a new open plan, use admissionPolicy programmable.custom-launch-policy.provenance.v1, feeObligations [] and publication.visibility listed. The project's own contracts may define owner controls, pause behavior, liquidity and fees. A Programmable stamp records provenance only; it does not certify safety, economics or tradability.",
    "Preflight the exact packed request with POST /v4/chains/4663/custom-launch-plans:preflight, then create with POST /v4/chains/4663/custom-launch-plans using the same bytes and an Idempotency-Key. Preserve both on retries. If action_required, follow the returned remediation and do not ask for a wallet signature yet. The API key cannot sign or broadcast. The controller wallet reviews and signs the exact prepared transaction separately; reconcile an uncertain transaction before sending again.",
    `After finality, read ${entry.workflows.customLaunchPlan.indexing.feed} and ${entry.workflows.customLaunchPlan.indexing.guide} for source-bound indexing. A verified launch identity is separate from market data and executable trading routes.`,
    "## Earlier Robinhood profiles",
    `The older /v4/chains/4663/custom-launches profile is for existing launch history and recovery; it does not accept new requests. MultiRole V2 information at ${entry.workflows.multiRoleProject.capabilities}, ${entry.workflows.multiRoleProject.guide} and ${entry.workflows.multiRoleProject.client} is for existing requests. Its Native20 and evidence_required rules do not determine eligibility for a new open Custom Launch Plan. The 4.1 profile is separate from the current Plan contract.`,
    "## Failure recovery",
    "401: check that the intended environment variable is set, and that the key is current. 403 or missing scope: report the actual required permission. 409 idempotency conflict: keep the original request; changed source requires a new version and idempotency key. 429: follow Retry-After. 503 or an unavailable capability: preserve IDs and retry the read later. Never bypass review, substitute a different chain, fabricate approval, or send duplicate launches because of a timeout.",
  ].join("\n\n");
  return new Response(`${content}\n`, { headers: {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
  } });
}
