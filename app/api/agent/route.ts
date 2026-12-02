import { PROGRAMMABLE_AGENT_ENTRY } from "@/lib/agent-connection";

export const dynamic = "force-static";

export function GET() {
  const entry = PROGRAMMABLE_AGENT_ENTRY;
  const { apiKeys, customLaunchHandoff, launchHistory } = entry.website;
  const { customLaunchPlan, customLaunch, multiRoleProject } = entry.workflows;
  return Response.json({
    ...entry,
    docsIndexUrl: "https://programmable.market/llms.txt",
    docsFullUrl: "https://programmable.market/llms-full.txt",
    website: { apiKeys, customLaunchHandoff, launchHistory },
    workflows: { customLaunchPlan, customLaunch, multiRoleProject },
  }, { headers: {
    "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
  } });
}
