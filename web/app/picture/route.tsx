import { sharePicture } from "@/lib/share-picture";

/** The picture for links to the home page and the requests. */
export function GET() {
  return sharePicture({
    title: "Ask the manual",
    below: "Answers about synths and Eurorack modules, only from the makers' manuals.",
  });
}
