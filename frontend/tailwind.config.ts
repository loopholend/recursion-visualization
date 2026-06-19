import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "SFMono-Regular", "Consolas", "monospace"],
      },
      boxShadow: {
        activeNode: "0 0 0 1px rgba(103,232,249,.9), 0 0 32px rgba(34,211,238,.35)",
      },
    },
  },
  plugins: [],
} satisfies Config;
