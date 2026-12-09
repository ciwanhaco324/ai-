/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: "#0b0f19",
          panel: "#111827",
          card: "#161f32",
          border: "#222d45",
        },
      },
    },
  },
  plugins: [],
};
