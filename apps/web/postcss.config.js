/**
 * @file apps/web/postcss.config.js
 * @purpose PostCSS pipeline for Tailwind v4 (`@tailwindcss/postcss` adapter).
 * @connections apps/web/src/styles/index.css, tailwind.config.js
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
