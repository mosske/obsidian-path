import type { Config } from "tailwindcss";

export default {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/pages/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        obsidian: "#0a0a0c",
        pathstone: "#141418",
        ash: "#1e1e24",
        ember: "#d94f3d",
        frost: "#6b7280",
      },
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      // The modal overlays use z-31 (and z-32 for NPC dialogs) so they stack
      // above the HUD (z-10/z-20/z-30) but below the creation gate (z-40).
      // Tailwind's default scale skips these — declare them explicitly, or
      // the classes generate no CSS and the modals render UNDER the HUD.
      zIndex: {
        31: "31",
        32: "32",
      },
    },
  },
  plugins: [],
} satisfies Config;
