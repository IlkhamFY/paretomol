import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'
import fs from 'fs'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // @paretomol/core/src/version.ts reads package.json via node:module;
    // replace it with a static export in the browser bundle.
    {
      name: 'core-version-browser',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id.endsWith('/version.js') || id === './version.js') {
          if (importer && importer.replace(/\\/g, '/').includes('packages/core/')) {
            return '\0virtual:paretomol-core-version';
          }
        }
        return null;
      },
      load(id) {
        if (id === '\0virtual:paretomol-core-version') {
          const pkg = JSON.parse(
            fs.readFileSync(path.resolve(__dirname, 'packages/core/package.json'), 'utf8')
          ) as { version: string };
          return `export const CORE_VERSION = ${JSON.stringify(pkg.version)};`;
        }
        return null;
      },
    },
    // WSL2/NTFS workaround: copyFileSync fails on Windows paths.
    // copyPublicDir is disabled; this plugin copies public/ using writeFileSync.
    {
      name: 'copy-public-wsl',
      closeBundle() {
        const publicDir = path.resolve(__dirname, 'public')
        const outDir = path.resolve(__dirname, 'dist')
        if (!fs.existsSync(publicDir)) return
        for (const file of fs.readdirSync(publicDir)) {
          const src = path.join(publicDir, file)
          const dest = path.join(outDir, file)
          fs.writeFileSync(dest, fs.readFileSync(src))
        }
      },
    },
  ],
  base: '/',
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
  build: {
    copyPublicDir: false, // handled by copy-public-wsl plugin above
  },
})
