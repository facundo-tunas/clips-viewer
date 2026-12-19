import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const CSP = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "img-src 'self' asset: data:",
  "media-src 'self' asset: blob:",
  "connect-src 'self' ws://localhost:*",
].join("; ");

/** Production builds: lock the page down and drop the dev-only react-scan script. */
const productionHtml = (): Plugin => ({
  name: "production-html",
  apply: "build",
  transformIndexHtml(html) {
    return html
      .replace(/\s*<script[^>]*react-scan[^>]*><\/script>/, "")
      .replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
  },
});

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), productionHtml()],

  // Keep Vite's output readable alongside Electron's logs.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "localhost",
    watch: {
      ignored: ["**/electron/**", "**/dist-electron/**", "**/release/**"],
    },
  },
});
