import type { Metadata } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, IBM_Plex_Sans, Space_Grotesk } from "next/font/google";
import { Toaster } from "sonner";
import { GlobalAIAssistant } from "@/components/assistant/GlobalAIAssistant";
import { AppSidebarShell } from "@/components/layout/AppSidebarShell";
import { SessionBootstrap } from "@/components/layout/SessionBootstrap";
import "@/styles/globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-space-grotesk",
});

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-sans",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-ibm-plex-mono",
});

export const metadata: Metadata = {
  title: "ClearPort AI — Stop L/C discrepancies and port demurrage",
  description:
    "AI trade compliance platform for Bangladeshi exporters, importers, and C&F agents. Audit L/C documents against UCP 600 & NBR HS codes and forecast Chattogram port delays.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${ibmPlexSans.variable} ${ibmPlexMono.variable}`}
      suppressHydrationWarning
    >
      <body suppressHydrationWarning>
        <SessionBootstrap />
        <AppSidebarShell>{children}</AppSidebarShell>
        <GlobalAIAssistant />
        <Toaster position="top-right" richColors />
      </body>
    </html>
  );
}
