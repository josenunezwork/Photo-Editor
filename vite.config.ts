import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vite evaluates this config in Node, where `process` is defined. Declared
// locally so we can read an env override without depending on @types/node.
declare const process: { env: Record<string, string | undefined> };

// Relative base so the same build runs from any static host: a GitHub Pages
// project site (https://user.github.io/gimpshop-web/), a root domain, or a
// local `vite preview`. The app is a single client-side page, so relative
// asset URLs resolve correctly regardless of the deploy path.
export default defineConfig({
  base: './',
  server: {
    // Honor a PORT override (used by container/preview tooling); default to 5173.
    port: process.env.PORT ? Number(process.env.PORT) : 5173,
  },
  preview: {
    port: process.env.PORT ? Number(process.env.PORT) : 4173,
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Peel the heavy, downstream-only libraries (Radix primitives, the
        // icon set) into their own long-lived cache chunks so app edits don't
        // bust them. React and the rest stay in `vendor` — splitting React out
        // too creates a vendor<->react import cycle for no caching win. PSD
        // parsing stays isolated so its on-demand import does not inflate startup.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('node_modules/ag-psd')
            || id.includes('node_modules/pako')
            || id.includes('node_modules/base64-js')
          ) return 'photoshop-vendor';
          if (id.includes('@radix-ui')) return 'radix';
          if (id.includes('lucide-react')) return 'icons';
          return 'vendor';
        },
      },
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
});
