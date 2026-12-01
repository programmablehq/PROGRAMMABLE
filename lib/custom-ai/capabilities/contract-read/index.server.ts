import "server-only";
import { defineTool, lookupInputSchema } from "../definition.server";
import { readContractKnowledge } from "../../knowledge.server";
import type { KnowledgeLookup } from "../../knowledge";
import { CustomAIError } from "../../types";
export default defineTool("contract", "Read contract metadata for an exact address on the currently selected network. Compare two providers at the same block and cache the result for 30 seconds. Read-only metadata.",
  (input, context) => {
    const lookup=input as KnowledgeLookup;
    if(lookup.chainId!==context.chainId)throw new CustomAIError("lookup","Use the currently selected network for this contract read.",422);
    return readContractKnowledge(lookup, context.signal);
  },()=>true,lookupInputSchema);
