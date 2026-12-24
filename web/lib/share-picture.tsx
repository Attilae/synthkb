import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { siteUrl } from "./site-url";

// The picture shown with a shared link. It is drawn without the site's CSS, so the colours
// of app/globals.css are repeated here. The site's font has variable widths, which the
// renderer cannot read, so assets/ holds the two cuts it needs.
const colors = { panel: "#ffd21f", foreground: "#17181a", surface: "#f3f3f2", screw: "#8b8f96" };
const size = { width: 1200, height: 630 };

const font = (file: string) => readFile(join(process.cwd(), "assets", file));
const fonts = Promise.all([font("archivo-heading.ttf"), font("archivo-text.ttf")]);

/** For `openGraph.images`. The path is a route that answers with sharePicture(). */
export const shareImage = (path: string, alt: string) => ({ url: siteUrl(path), alt, ...size });

const MIN_TITLE = 40;

/** The largest size at which the title fits in 290 px of height, by estimate. */
function titleSize(title: string, width: number): number {
  for (let size = 132; size > MIN_TITLE; size -= 4) {
    const perLine = Math.floor(width / (size * 0.68));
    let lines = 1;
    let used = 0;
    for (const word of title.split(/\s+/)) {
      if (word.length > perLine) lines = Infinity;
      if (used && used + 1 + word.length > perLine) {
        lines++;
        used = 0;
      }
      used += (used && 1) + word.length;
    }
    if (lines * size * 1.1 <= 290) return size;
  }
  return MIN_TITLE;
}

/** A blank panel, true to scale like components/faceplate.tsx. */
function Panel({ hp }: { hp: number }) {
  const scale = Math.min(400 / 128.5, 420 / (hp * 5.08));
  const [width, height] = [hp * 5.08 * scale, 128.5 * scale];
  const screw = 4.8 * scale;
  const xs = hp * 5.08 < 12 ? [width / 2] : [6 * scale, width - 6 * scale];
  return (
    <div
      style={{
        display: "flex",
        position: "relative",
        flexShrink: 0,
        width,
        height,
        background: colors.surface,
        border: `3px solid ${colors.foreground}`,
      }}
    >
      {xs.flatMap((x) =>
        [5 * scale, height - 5 * scale].map((y) => (
          <div
            key={`${x} ${y}`}
            style={{
              position: "absolute",
              left: x - screw / 2 - 3,
              top: y - screw / 2 - 3,
              width: screw,
              height: screw,
              borderRadius: screw,
              background: colors.screw,
            }}
          />
        )),
      )}
    </div>
  );
}

export async function sharePicture({
  above,
  title,
  below,
  hp,
}: {
  above?: string;
  title: string;
  below: string;
  /** Draws a module of this width. */
  hp?: number;
}): Promise<Response> {
  const [heading, text] = await fonts;
  const panelWidth = hp ? Math.min(420, (hp * 5.08 * 400) / 128.5) : 0;
  const textWidth = size.width - 2 * 72 - (hp ? panelWidth + 56 : 0);
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: 72,
        background: colors.panel,
        color: colors.foreground,
        fontFamily: "Text",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: textWidth,
          height: "100%",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          {above && <div style={{ fontSize: 44 }}>{above}</div>}
          <div
            style={{
              fontFamily: "Heading",
              fontSize: titleSize(title, textWidth),
              lineHeight: 1.1,
              letterSpacing: "-0.01em",
              wordBreak: "break-word",
              // A name can have 200 characters.
              display: "block",
              lineClamp: 6,
            }}
          >
            {title}
          </div>
          <div style={{ fontSize: 38, lineHeight: 1.35, marginTop: 20 }}>{below}</div>
        </div>
        <div style={{ fontFamily: "Heading", fontSize: 40 }}>Synth KB</div>
      </div>
      {hp ? <Panel hp={hp} /> : null}
    </div>,
    {
      ...size,
      fonts: [
        { name: "Heading", data: heading },
        { name: "Text", data: text },
      ],
      // Specs can be corrected later, so not for a year as by default.
      headers: { "Cache-Control": "public, max-age=3600" },
    },
  );
}
