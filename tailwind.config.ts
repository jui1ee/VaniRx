import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./hooks/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        clinical: {
          50: "#F0FDFA",
          100: "#CCFBF1",
          200: "#99F6E4",
          300: "#5EEAD4",
          400: "#2DD4BF",
          500: "#14B8A6",
          600: "#0D9488",
          700: "#0F766E",
          800: "#115E59",
          900: "#134E4A",
          950: "#042F2E",
        },
      },
      fontFamily: {
        sans: [
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Noto Sans Devanagari",
          "Noto Sans Tamil",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      minHeight: {
        touch: "44px",
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 118, 110, 0.06), 0 8px 24px -12px rgba(15, 118, 110, 0.18)",
      },
    },
  },
  plugins: [],
};

export default config;
