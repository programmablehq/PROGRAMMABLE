import type { MetadataRoute } from "next";
import { DOCUMENTATION } from "@/lib/documentation";

const SITE_ORIGIN = "https://programmable.market";

const PUBLIC_ROUTES = [
  "",
  "/developers/api-keys",
  DOCUMENTATION.quickstart,
  DOCUMENTATION.developers,
  DOCUMENTATION.customLaunch,
  DOCUMENTATION.base,
  DOCUMENTATION.hyperevm,
  DOCUMENTATION.elysium,
  DOCUMENTATION.indexing,
  DOCUMENTATION.ethereumIndexing,
  DOCUMENTATION.robinhoodIndexing,
  DOCUMENTATION.verify,
  DOCUMENTATION.api,
  DOCUMENTATION.launchStamps,
  DOCUMENTATION.ethereumStamp,
  DOCUMENTATION.status,
  DOCUMENTATION.trust,
  "/agents.md",
  "/llms.txt",
  "/llms-full.txt",
  "/privacy",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_ROUTES.map((route) => ({
    url: `${SITE_ORIGIN}${route}`,
  }));
}
