import { ImageResponse } from "next/og";

export const alt = "PostPilot: social media op de automatische piloot";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Voorbeeld dat verschijnt als iemand een link naar de site deelt
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          color: "#e6f2f0",
          background: "linear-gradient(135deg, #051416 0%, #0b3a3a 65%, #7a5a14 130%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 40, fontWeight: 700 }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #0f9488, #22b07d 55%, #f5a524)",
            }}
          >
            <svg viewBox="0 0 24 24" width="42" height="42" fill="none">
              <path d="M21.5 2.5 2.8 10.2c-.8.3-.8 1.5.1 1.7l6.6 1.9 1.9 6.6c.2.9 1.4.9 1.7.1L21.5 2.5Z" fill="white" />
            </svg>
          </div>
          PostPilot
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 84, fontWeight: 800, lineHeight: 1.05 }}>
          <span>Je social media op de</span>
          <span style={{ color: "#fbbf4a" }}>automatische piloot.</span>
        </div>
        <div style={{ display: "flex", fontSize: 32, color: "#a9c4c1" }}>Schrijven, laten goedkeuren door je klant en inplannen</div>
      </div>
    ),
    size,
  );
}
