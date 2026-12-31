import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/lib/site-url";

export default async function robots(): Promise<MetadataRoute.Robots> {
  // The address of the site is only known when the server runs, not in the build.
  await connection();
  return {
    rules: {
      userAgent: "*",
      // Pages that need an account, or that only one person can open.
      disallow: [
        "/answers/",
        "/api/",
        "/assistants",
        "/consent",
        "/forgot-password",
        // Planning a rack is open to everyone, saved ones are not.
        "/racks/",
        "/research",
        "/reset-password",
        "/review",
        "/sign-in",
        "/sign-up",
        "/upload",
      ],
    },
    sitemap: siteUrl("/sitemap.xml"),
  };
}
