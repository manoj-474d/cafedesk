import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'inject-canonical-hero-preload',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler() {
            return [
              {
                tag: 'link',
                attrs: {
                  rel: 'preload',
                  as: 'image',
                  href: '/cafedesk-bengaluru-cafe-discovery.webp',
                  type: 'image/webp',
                  fetchpriority: 'high',
                },
                injectTo: 'head',
              },
            ];
          },
        },
      },
    ],
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-router-dom',
        '@supabase/supabase-js',
        'lucide-react',
      ],
    },
    build: {
      chunkSizeWarningLimit: 550,
      rolldownOptions: {
        output: {
          manualChunks(moduleId: string) {
            if (moduleId.includes('node_modules')) {
              if (
                moduleId.includes('/react/') ||
                moduleId.includes('/react-dom/') ||
                moduleId.includes('/react-router')
              ) {
                return 'react-vendor';
              }
              if (moduleId.includes('@supabase/')) {
                return 'supabase-vendor';
              }
              if (moduleId.includes('@vis.gl/react-google-maps')) {
                return 'maps-vendor';
              }
              if (moduleId.includes('lucide-react')) {
                return 'icons-vendor';
              }
            }
            if (
              moduleId.includes('/src/data/cafes.') ||
              moduleId.includes('/src/config/localities.')
            ) {
              return 'catalog-data';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
