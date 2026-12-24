import { cache } from "react";
import { tryAiFetch } from "@/lib/ai-service";
import type { ItemPage } from "@/lib/catalog";

/** The item, "missing" if nobody may see it, or null if the service is down. */
export const getItem = cache(async (id: string): Promise<ItemPage | "missing" | null> => {
  if (!/^\d{1,15}$/.test(id)) return "missing";
  const response = await tryAiFetch(null, `/catalog/${id}`);
  if (response?.status === 404) return "missing";
  if (response?.ok) return response.json();
  if (response) console.error(`AI service: ${response.status} for item ${id}`);
  return null;
});
