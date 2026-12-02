const retiredWebsiteApiPaths = [
  "/api/admin/foundation-releases",
  "/api/admin/modules",
  "/api/custom-ai",
  "/api/explore",
  "/api/late-migration",
  "/api/launch",
  "/api/launch-destination",
  "/api/launch-share",
  "/api/main-token-migration",
  "/api/market",
  "/api/module-foundation",
  "/api/module-mode",
  "/api/ops/classic-v4-canary",
  "/api/ops/custom-ai-index",
  "/api/prediction",
  "/api/profile",
  "/api/retired-prediction",
  "/api/swap",
  "/api/trade",
];

export function isRetiredWebsiteApi(pathname: string): boolean {
  return retiredWebsiteApiPaths.some((prefix) =>
    pathname === prefix || pathname.startsWith(prefix + "/"));
}
