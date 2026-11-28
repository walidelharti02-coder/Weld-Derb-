import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Weld Derb 2026 — ولد الدرب",
  description:
    "Weld Derb 2026: open-world driving in real Moroccan cities — Casablanca, Rabat, Marrakech, Tanger, Fès. C90, petit taxi & triporteur.",
  applicationName: "Weld Derb 2026",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0b0906",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr">
      <body className="antialiased">{children}</body>
    </html>
  );
}
