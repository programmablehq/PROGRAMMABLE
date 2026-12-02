const PROGRAMMABLE_WEBSITE_ORIGIN = "https://programmable.market";

export function allowsLaunchReviewOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  // The tunnel preserves the browser's Origin while Next.js sees the local listener URL.
  return !origin || origin === url.origin
    || (url.hostname === "127.0.0.1" && origin === PROGRAMMABLE_WEBSITE_ORIGIN);
}
