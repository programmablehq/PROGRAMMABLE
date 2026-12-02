import { programmablePublicOpenApi } from "@/lib/public-openapi";
import { isRetiredWebsiteApi } from "@/lib/website-product-scope";

export const dynamic = "force-static";

export function GET() {
  const paths = Object.fromEntries(
    Object.entries(programmablePublicOpenApi.paths)
      .filter(([pathname]) => !isRetiredWebsiteApi(pathname)),
  );
  return Response.json({ ...programmablePublicOpenApi, paths }, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
      Link: '<https://programmable.market/docs/developers>; rel="describedby"',
    },
  });
}
