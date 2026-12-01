import { readFileSync, writeFileSync } from "node:fs";
import {
  DIRECT_NATIVE_PROGRAMMABLE_TRADE_FEE_POLICY_V36_AUTOMATIC_V4 as automaticPolicy,
  directNativeProgrammableTradeFeePolicyHashV36,
} from "../packages/launch/src/profile-v36.mjs";

// The 3.6.0 document is also a release input for other chains.
const directory = new URL("../public/openapi/", import.meta.url);
const spec = JSON.parse(readFileSync(new URL("custom-launch-v3.6.json", directory), "utf8"));
const output = new URL("custom-launch-v3.6.1.json", directory);
const schemas = spec.components.schemas;
const fees = spec["x-programmable-trading-fees"];
const hash = directNativeProgrammableTradeFeePolicyHashV36(automaticPolicy);
const automaticRef = { $ref: "#/components/schemas/EthereumAutomaticTradeFeePolicyV36" };
const recipient = automaticPolicy.defaultCollection.recipient;

spec.info.version = "3.6.1";
fees.policy = automaticPolicy;
fees.policyHash = hash;
fees.supportedPolicies.push({ policyHash: hash, policy: automaticPolicy });
fees.buyFee = `floor(funded native input * ${automaticPolicy.rateBps} / 10000)`;
fees.sellFee = `floor(gross native output credit * ${automaticPolicy.rateBps} / 10000)`;
fees.native30Waiver = "A policy with a native30Waiver permits a zero additional routed fee after the server verifies its specified runtime and trade accrual.";

schemas.EthereumAutomaticTradeFeePolicyV36 = { const: automaticPolicy };
schemas.ProgrammableTradeFeePolicyV36.oneOf.push(automaticRef);
const capabilities = schemas.CustomLaunchCapabilitiesV1.properties;
capabilities.automaticPlatformFees = {
  type: "object",
  required: ["policyId", "status", "chainId", "teamWallet", "platformFeeBps", "buybackBps", "nativePayoutBps", "activationTime", "router"],
  properties: {
    policyId: { enum: ["programmable.automatic-platform-fees.v1", "programmable.automatic-platform-fees.v2"] },
    status: { const: "active" }, chainId: { const: "1" }, teamWallet: { const: recipient },
    platformFeeBps: { const: automaticPolicy.rateBps }, buybackBps: { const: 0 }, nativePayoutBps: { const: 10000 },
    activationTime: { type: "string", format: "date-time" }, router: { type: "null" },
  },
};
for (const envelope of [
  capabilities.programmableTradeFeePolicy,
  schemas.RoutingFeePolicyBindingV36,
]) {
  envelope.properties.policyHash.enum.push(hash);
  envelope.allOf.push({
    if: { properties: { policy: automaticRef } },
    then: { properties: { policyHash: { const: hash } } },
  });
}

function feeFields(policy) {
  return {
    claimAuthority: { const: policy.defaultCollection.recipient },
    programmableFeeHundredthsOfBip: { const: policy.ratePpm },
  };
}

schemas.DirectNativeHookGraphProfileV1.allOf.push({
  if: { properties: { programmableTradeFeePolicy: automaticRef } },
  then: { properties: { platformFeePolicy: { properties: feeFields(automaticPolicy) } } },
});

const binding = schemas.DirectNativePlatformFeeBindingV1;
for (const shape of [schemas.PlatformFeePolicyV1, binding]) {
  shape.description = "The selected launch policy sets the fee rate and claim authority. Per-trade evidence establishes collection.";
  shape.properties.claimAuthority.enum.push(recipient);
}
for (const variant of binding.properties.claimBinding.oneOf) {
  variant.properties.claimAuthority.enum.push(recipient);
  if (variant.properties.payoutRecipient) variant.properties.payoutRecipient.enum.push(recipient);
}

// The binding repeats the same authority inside each claim mode.
binding.oneOf = fees.supportedPolicies.map(({ policy }) => {
  const authority = { const: policy.defaultCollection.recipient };
  return { properties: {
    ...feeFields(policy),
    claimBinding: { properties: { claimAuthority: authority, payoutRecipient: authority } },
  } };
});

// A signed request binds that rate and recipient to the selected profile version.
for (const { policy } of fees.supportedPolicies) {
  const selectedPolicy = { properties: { policyVersion: { const: policy.policyVersion } } };
  const platformFeeBinding = { properties: feeFields(policy) };
  schemas.CustomLaunchCreateRequestV3.allOf.push({
    if: { properties: { launchProfile: { properties: { programmableTradeFeePolicy: selectedPolicy } } } },
    then: { properties: { launchProfileSelection: { properties: { platformFeeBinding } } } },
  });
}

const bytes = JSON.stringify(spec, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== bytes) throw new Error("Regenerate the Ethereum 3.6.1 OpenAPI document");
} else {
  writeFileSync(output, bytes);
}
