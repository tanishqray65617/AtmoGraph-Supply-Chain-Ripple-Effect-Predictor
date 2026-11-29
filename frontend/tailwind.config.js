/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Montserrat"', 'sans-serif'],
        mono: ['"Montserrat"', 'monospace'],
      },
      colors: {
        background: "#F3F2EE",
        surface: "#FFFFFF",
        ink: "#111216",
        accent: "#FF5722",
        purpleAccent: "#7B5CFF",
        limeAccent: "#D4F542",
        risk: {
          low: "#10B981",
          medium: "#F59E0B",
          high: "#FF5722",
          critical: "#DC2626"
        }
      }
    },
  },
  plugins: [],
}
