import { brandIcon } from "@/lib/brand-icon";

// Home-screen icons for Android and the web manifest: /pwa-icon/192 and /pwa-icon/512.
export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  const px = size === "192" ? 192 : 512;
  return brandIcon(px, false);
}
