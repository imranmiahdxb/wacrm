import type { Metadata, Viewport } from "next";
import { PhoneShell } from "./phone-shell";

// The phone app: full-screen job cards, added to the home screen from Safari.
export const metadata: Metadata = {
  title: "Hermes",
  robots: { index: false, follow: false, nocache: true },
  appleWebApp: { capable: true, title: "Hermes", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#020617",
};

export default function PhoneLayout({ children }: { children: React.ReactNode }) {
  return <PhoneShell>{children}</PhoneShell>;
}
