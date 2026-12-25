import type { Metadata } from "next";
import { Bebas_Neue, Hanken_Grotesk, IBM_Plex_Mono } from "next/font/google";
import { OfflineSupport } from "@/components/offline-support";
import { WorkHubProvider } from "@/lib/work-hub-store";
import "./globals.css";

const hankenGrotesk = Hanken_Grotesk({
  variable: "--font-hanken-grotesk",
  subsets: ["latin"],
});

const bebasNeue = Bebas_Neue({
  variable: "--font-bebas-neue",
  weight: "400",
  subsets: ["latin"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  weight: ["400", "500"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Work Hub",
  description:
    "A personal productivity dashboard for tasks, projects, notes, and quick links.",
  icons: {
    icon: "/logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${hankenGrotesk.variable} ${bebasNeue.variable} ${plexMono.variable} antialiased`}
      >
        <OfflineSupport />
        <WorkHubProvider>{children}</WorkHubProvider>
      </body>
    </html>
  );
}
