import type { Metadata } from "next";
import { Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import type { CatalogItem } from "@/lib/catalog";
import { getCurrentUser } from "@/lib/session";
import { Planner } from "../planner";

export const metadata: Metadata = { title: "New rack | Synth KB" };

export default function NewRackPage() {
  return (
    <main className="mx-auto w-full max-w-[1400px] grow px-6 py-9">
      <h1 className="heading text-4xl sm:text-5xl">New rack</h1>
      {/* A screen tall, so that nothing below it moves. */}
      <Suspense fallback={<div className="min-h-dvh" />}>
        <NewRack />
      </Suspense>
    </main>
  );
}

async function NewRack() {
  const [user, catalog] = await Promise.all([
    getCurrentUser(),
    aiGet<CatalogItem[]>(null, "/catalog"),
  ]);
  return <Planner catalog={catalog} signedIn={user !== null} />;
}
