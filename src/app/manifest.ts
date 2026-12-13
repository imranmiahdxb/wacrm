import type { MetadataRoute } from "next";

// "Add to Home Screen" turns the phone page into an app: opens full screen on the job cards.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Hermes · Dubai Real Estate",
    short_name: "Hermes",
    description: "Your CRM's jobs, one card per person.",
    start_url: "/m",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#020617",
    theme_color: "#020617",
    icons: [
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
    ],
  };
}
