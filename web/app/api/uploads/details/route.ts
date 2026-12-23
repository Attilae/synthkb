import { sendPdf } from "@/lib/send-pdf";

/** What a PDF says about itself, to fill in the upload form. The file is not kept. */
export async function POST(request: Request) {
  const response = await sendPdf(request, "/documents/details");
  return response.ok ? Response.json(await response.json()) : response;
}
