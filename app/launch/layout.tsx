import type { ReactNode } from "react";
import { redirect } from "next/navigation";

export default function LaunchLayout({ children }: Readonly<{ children: ReactNode }>) {
  if (process.env.NODE_ENV === "development" && process.env.CUSTOM_AI_LOCAL_PREVIEW === "true") {
    return children;
  }
  redirect("/developers/api-keys");
}
