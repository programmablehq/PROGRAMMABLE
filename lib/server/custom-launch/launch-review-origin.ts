const PROGRAMMABLE_WEBSITE_ORIGIN = "https://programmable.market";

export function allowsLaunchReviewOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  // Next.js can present a 127.0.0.1 listener as localhost in the request URL.
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return !origin || origin === url.origin
    || (loopback && origin === PROGRAMMABLE_WEBSITE_ORIGIN);
}
