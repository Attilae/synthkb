import type { Metadata } from "next";
import { Suspense } from "react";
import { aiFetch } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Admin | Synth KB" };

export default function AdminPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-24">
      <Suspense fallback={<p>Loading…</p>}>
        <Admin />
      </Suspense>
    </main>
  );
}

async function Admin() {
  const user = await requireAdmin();
  // 100 is the most the AI service returns at once.
  const response = await aiFetch(user, "/submissions?limit=100").catch(() => null);
  let message = "The review queue is unavailable. Check that the AI service is running.";
  if (response?.ok) {
    const page: { submissions: unknown[]; next_after: number | null } = await response.json();
    const count = page.submissions.length;
    message = `Uploads waiting for review: ${count}${page.next_after === null ? "" : "+"}`;
  } else if (response) {
    console.error(`AI service answered ${response.status} for /submissions`);
  }
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Admin</h1>
      <p>{message}</p>
    </>
  );
}
