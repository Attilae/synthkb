import type { Metadata } from "next";
import { SiteHeader } from "@/components/site-header";
import { archivo } from "./font";
import "./globals.css";

export const metadata: Metadata = {
  title: "Synth KB",
  description: "A reviewed knowledge base for synthesizers and Eurorack modules.",
  // The title and description of each page are added to these.
  openGraph: { siteName: "Synth KB", type: "website" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${archivo.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
