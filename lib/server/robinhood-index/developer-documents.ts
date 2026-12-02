const developerOrigin = "https://developers.programmable.family";
// Reviewed public source for the discovery document, chain manifests, schemas
// and ABI. The Developer service reads these same files from its repository.
const publishedSource = "https://raw.githubusercontent.com/programmablehq/Developers/bbbb4738e6158a5806a8858a3f6c0bd8d6401053/";
const publishedPaths = new Map([
  ["/.well-known/programmable.json", "public/.well-known/programmable.json"],
  ["/api/v2/manifests/4663", "deployments/robinhood-v2.json"],
  ["/abis/programmable-launch-stamp-router-v1.json", "abis/programmable-launch-stamp-router-v1.json"],
]);
let retryHostedAt = 0;

export async function readRouterDeveloperDocument(url: URL, { signal }: { signal: AbortSignal }) {
  if (url.origin !== developerOrigin || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid Robinhood Developer document URL");
  }
  const repositoryPath = publishedPaths.get(url.pathname)
    ?? (/^\/schemas\/v2\/[a-z0-9-]+\.schema\.json$/.test(url.pathname) ? url.pathname.slice(1) : undefined);
  if (!repositoryPath || Date.now() >= retryHostedAt) {
    const response = await fetch(url, { signal, redirect: "error", cache: "no-store" });
    if (!repositoryPath || ![402, 502, 503, 504].includes(response.status)) return response;
    await response.body?.cancel();
    // A hosting suspension covers all documents. Avoid probing it for every
    // schema reference while the independent chain verification is running.
    if (response.status === 402) retryHostedAt = Date.now() + 60_000;
  }
  return fetch(publishedSource + repositoryPath, { signal, redirect: "error", cache: "force-cache" });
}
