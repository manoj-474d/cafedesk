import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'offline.html'],
        manifest: {
          id: '/',
          name: 'CafeDesk — Bengaluru Cafes',
          short_name: 'CafeDesk',
          description:
            'Discover affordable, study-friendly, work-friendly and Wi-Fi cafes across Bengaluru.',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait-primary',
          theme_color: '#1c1613',
          background_color: '#faf7f2',
          categories: ['food', 'productivity', 'lifestyle'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,woff2}'],
          globIgnores: ['src/assets/**'],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/admin/, /^\/owner/, /^\/offline\.html$/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts',
                expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              urlPattern: /\/src\/assets\/.*\.(jpg|jpeg|png|webp|svg)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cafedesk-assets',
                expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              urlPattern: /\/api\/public\/bootstrap$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'cafedesk-bootstrap',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 },
              },
            },
            {
              urlPattern: /\/api\/locations(\/.*)?$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'cafedesk-cafes-api',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 7 },
              },
            },
          ],
        },
      }),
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
                  href: '/src/assets/images/hero_cafedesk_interior_1794976059561.jpg',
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
