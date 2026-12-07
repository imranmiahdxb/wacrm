import { ImageResponse } from "next/og";

/** The brand mark (purple square, white chat glyph) at any size, for the home-screen icons. */
export function brandIcon(px: number, rounded = true): ImageResponse {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#7c3aed", borderRadius: rounded ? Math.round(px * 0.2) : 0 }}>
        <svg width={Math.round(px * 0.6)} height={Math.round(px * 0.6)} viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </div>
    ),
    { width: px, height: px },
  );
}
