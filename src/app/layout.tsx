import type { Metadata } from "next";
import { Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Obsidian Path",
  description:
    "A 2D top-down retro procedural roguelite — descend the path, survive the dark.",
  applicationName: "The Obsidian Path",
  // PWA: app-name/manifest hooks so mobile browsers offer "Add to Home Screen"
  // with the right name and icon.
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/icon-192.png",
  },
};

// PWA mobile scaling: device-width keeps the canvas at viewport width (no
// horizontal scroll), initial-scale=1 avoids a zoom pop-in, and
// maximum-scale=1 stops iOS double-tap zoom mid-combat. minimum-scale guards
// against accidental pinch-zoom while the player is being chased.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  minimumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full">
      <body className="relative h-full w-full overflow-hidden bg-obsidian text-slate-200 antialiased">
        {children}
      </body>
    </html>
  );
}
