import type { NextConfig } from "next";
import { DOCUMENTATION, GITBOOK_PROXY_ORIGIN, LEGACY_DOCUMENTATION } from "./lib/documentation";
import { isLocalCustomAiPreview } from "./lib/website-product-scope";

export function createContentSecurityPolicy(isDevelopment: boolean, appPreviews = false) {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    [
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      isDevelopment ? "'unsafe-eval'" : "",
      "https://auth.privy.io",
      "https://*.privy.io",
      "https://challenges.cloudflare.com",
      "https://hcaptcha.com",
      "https://*.hcaptcha.com",
    ].filter(Boolean).join(" "),
    "script-src-attr 'none'",
    [
      "style-src 'self' 'unsafe-inline'",
      "https://hcaptcha.com",
      "https://*.hcaptcha.com",
    ].join(" "),
    "img-src 'self' blob: data: https:",
    "font-src 'self' data: https:",
    [
      "connect-src 'self' https: wss:",
      isDevelopment ? "http: ws:" : "",
    ].filter(Boolean).join(" "),
    [
      "frame-src 'self'",
      appPreviews ? "https://*.vercel.app" : "",
      "https://dexscreener.com",
      "https://auth.privy.io",
      "https://*.privy.io",
      "https://verify.walletconnect.com",
      "https://verify.walletconnect.org",
      "https://*.walletconnect.com",
      "https://*.walletconnect.org",
      "https://challenges.cloudflare.com",
      "https://hcaptcha.com",
      "https://*.hcaptcha.com",
    ].filter(Boolean).join(" "),
    "worker-src 'self' blob:",
    "media-src 'self' blob: data: https:",
    "manifest-src 'self'",
    ...(isDevelopment ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

const contentSecurityPolicy = createContentSecurityPolicy(
  process.env.NODE_ENV === "development",
);

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy,
  },
  {
    key: "Permissions-Policy",
    value: "browsing-topics=(), camera=(), geolocation=(), microphone=()",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
];

export const sharpRuntimeFiles = [
  "./node_modules/sharp/**/*",
  "./node_modules/@img/**/*",
];

const customAIWorkerFiles = [
  "./scripts/custom-ai/*-worker.mjs",
  "./scripts/custom-ai/artifact-hash.mjs", "./scripts/custom-ai/composable-module.mjs",
  "./scripts/custom-ai/validate-module.mjs", "./scripts/custom-ai/validate-lifecycle.mjs",
  "./scripts/custom-ai/general-v4-world.mjs", "./scripts/custom-ai/general-v4-fixture.json",
  "./scripts/custom-ai/general-protected-v4-world.mjs", "./scripts/custom-ai/general-protected-v4-fixture.json",
  "./scripts/custom-ai/protected-world-fixture-pin.mjs",
  "./scripts/custom-ai/declared-events.mjs",
  "./scripts/custom-ai/execution-trace.mjs",
  "./scripts/custom-ai/fixture-signatures.mjs",
  "./scripts/custom-ai/core-bundle.json", "./scripts/custom-ai/toolchain/node_modules/**/*",
];
const customAIPackFiles = [...customAIWorkerFiles, "./packages/launch/package.json", "./packages/launch/src/**/*", "./packages/launch/contracts/**/*"];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@vercel/sandbox", "undici"],
  outputFileTracingIncludes: {
    "/api/custom-ai": customAIWorkerFiles,
    "/api/custom-ai/preview": customAIWorkerFiles,
    "/api/custom-ai/platform/worker": customAIWorkerFiles,
    "/api/custom-ai/general-launch": customAIPackFiles,
    "/api/custom-ai/image": sharpRuntimeFiles,
    "/api/token-image": sharpRuntimeFiles,
    "/api/prediction/asset-logo/*": sharpRuntimeFiles,
    "/api/profile/projects/*/article/media": sharpRuntimeFiles,
  },
  async headers() {
    return [
      {
        // GitBook serves its own application and security policy under /docs.
        // Website-only script restrictions must not block its scripts or search.
        source: "/:path((?!docs(?:/|$)).*)",
        headers: securityHeaders,
      },
      {
        // Generated app previews use isolated Vercel origins and a sandboxed iframe.
        // Keep this frame destination confined to the project workspace.
        source: "/launch/custom-ai",
        headers: [{
          key: "Content-Security-Policy",
          value: createContentSecurityPolicy(process.env.NODE_ENV === "development", true),
        }],
      },
    ];
  },
  async redirects() {
    return [
      ...[
        "/admin/foundation-releases",
        "/admin/modules",
        "/analytics",
        "/developer-reference/custom-ai",
        "/developer-reference/module-mode",
        "/developer-reference/module-mode-indexing",
        "/developer-reference/stock-paired",
        "/developers/hooks",
        "/developers/modules",
        "/docs/creators",
        "/docs/developers/module-mode",
        "/docs/economics",
        "/docs/launch",
        "/docs/models",
        "/docs/tokens",
        "/docs/v4-token",
        "/explore",
        "/hookathon",
        "/late-migration",
        "/markets",
        "/migration",
        "/modules",
        "/ops/classic-v4-canary",
        "/profile",
        "/share",
        "/statistics",
        "/swap",
        "/token",
      ].map((section) => ({
        source: section + "/:path*",
        destination: "/",
        permanent: false,
      })),
      {
        // The existing localhost-only AI browser fixture still exercises saved drafts.
        source: isLocalCustomAiPreview()
          ? "/launch/:path((?!custom-ai(?:/|$)).*)"
          : "/launch/:path*",
        destination: "/",
        permanent: false,
      },
      {
        source: "/docs",
        destination: DOCUMENTATION.quickstart,
        permanent: false,
      },
      ...[
        "/docs/developers/indexing/foundation-indexing",
        "/docs/developers/indexing/module-mode-indexing",
        "/docs/developers/module-mode-indexing",
        "/docs/developers/module-mode-indexing.md",
        "/docs/llms.txt",
        "/docs/llms-full.txt",
      ].map((source) => ({
        source,
        destination: source.startsWith("/docs/llms") ? source.slice(5) : DOCUMENTATION.quickstart,
        permanent: false,
      })),
      {
        source: "/docs/developers/custom-launch.md",
        destination: "/developers/custom-launch-api-v1.md",
        permanent: false,
      },
      {
        source: "/docs/developers.md",
        destination: "/docs/developers/developers.md",
        permanent: false,
      },
      ...Object.entries(LEGACY_DOCUMENTATION).flatMap(([source, destination]) => {
        const [page, hash] = destination.split("#");
        return [
          { source, destination, permanent: false },
          ...source.startsWith("/docs/")
            && !["/docs/developers/custom-launch", "/docs/developers/module-mode-indexing"].includes(source)
            ? [{ source: `${source}.md`, destination: `${page}.md${hash ? `#${hash}` : ""}`, permanent: false }]
            : [],
        ];
      }),
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.programmable.market" }],
        destination: "https://programmable.market/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Keep the documented URLs current while retaining the release-bound CLI source files.
        { source: "/openapi/custom-launch-v1.json", destination: "/openapi/custom-launch-v1.4.1.json" },
        { source: "/openapi/custom-launch-v2.json", destination: "/openapi/custom-launch-v2.0.1.json" },
        ...["base", "hyperevm", "elysium"].map((chain) => ({
          source: `/openapi/${chain}-custom-launch-v1.json`,
          destination: `/openapi/${chain}-custom-launch-v1.1.json`,
        })),
        {
          source: "/docs.md",
          destination: `${GITBOOK_PROXY_ORIGIN}/.md`,
        },
        {
          source: "/docs",
          destination: GITBOOK_PROXY_ORIGIN,
        },
        {
          source: "/docs/:path*",
          destination: `${GITBOOK_PROXY_ORIGIN}/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
