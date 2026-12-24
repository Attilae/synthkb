import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { aiGet } from "@/lib/ai-service";
import type { CatalogItem } from "@/lib/catalog";
import { siteUrl } from "@/lib/site-url";

/** The public pages: every item with a published manual, and the few fixed ones. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const items = await aiGet<CatalogItem[]>(null, "/catalog");
  // An error makes search engines come back. A list without items would look final.
  if (!items) throw new Error("The catalog is unavailable, so there is no sitemap.");
  const paths = ["/", "/requests", "/privacy", ...items.map(({ id }) => `/items/${id}`)];
  return paths.map((path) => ({ url: siteUrl(path) }));
}
