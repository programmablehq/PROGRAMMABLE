import type { Metadata } from "next";

import { LandingPage } from "@/components/landing-page";

const pageDescription =
  "Explore coins on Programmable and launch custom contracts through the API.";
const pageSocialImage =
  "https://programmable.market/og/programmable-landing-preview-v2-1200x630.jpg";

export const metadata: Metadata = {
  title: "Programmable",
  description: pageDescription,
  openGraph: {
    type: "website",
    url: "https://programmable.market",
    siteName: "Programmable",
    title: "Programmable · Explore coins",
    description: pageDescription,
    images: [
      {
        url: pageSocialImage,
        secureUrl: pageSocialImage,
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: "Programmable over a vivid floral night garden",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Programmable · Explore coins",
    description: pageDescription,
    creator: "@ProgrammableHQ",
    images: [
      {
        url: pageSocialImage,
        alt: "Programmable over a vivid floral night garden",
      },
    ],
  },
};

export default function HomePage() {
  return <LandingPage />;
}
