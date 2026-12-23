import { sendPdf } from "@/lib/send-pdf";

export async function POST(request: Request) {
  const response = await sendPdf(request, "/documents");
  return response.ok ? new Response(null, { status: 201 }) : response;
}
