import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

import {fileURLToPath} from 'url';
import fs from 'fs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(() => {
  return {
    // Expose all safe public VITE_ prefixed environment variables to the frontend.
    // Secrets (GEMINI_API_KEY, AZAMPAY_CLIENT_SECRET, OWNER_EMAIL, OWNER_PHONE, OWNER_ACCESS_CODE) remain strictly on the server.
    envPrefix: ['VITE_'],
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        filename: 'workbox-precache-sw.js',
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: [
          'favicon-32x32.png',
          'apple-touch-icon.png',
          'wavelink-logo.png',
          'icon.svg',
        ],
        manifest: {
          id: '/',
          name: 'Kelyx',
          short_name: 'Kelyx',
          description:
            'Real-time social network with messaging, voice & video calls, feed moments, and push notifications.',
          theme_color: '#F97316',
          background_color: '#F8FAFC',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/wavelink-logo.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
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
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/OneSignalSDK*.js', '**/firebase-messaging-sw.js', '**/sw.js'],
          navigateFallbackDenylist: [/^\/api/, /^\/OneSignalSDK/, /^\/push\//],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      {
        name: 'validate-frontend-env',
        buildStart() {
          try {
            const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
            let config: Record<string, string> = {};
            if (fs.existsSync(configPath)) {
              config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
            }
            const required = ['projectId', 'apiKey', 'authDomain', 'appId'];
            const missing = required.filter(
              (key) => !config[key] && !process.env[`VITE_FIREBASE_${key.toUpperCase()}`]
            );
            if (missing.length > 0) {
              console.warn(
                `\n⚠️  [WaveLink Build Notice]: Missing frontend configuration parameters: ${missing.join(
                  ', '
                )}. Please check firebase-applet-config.json or frontend environment variables.\n`
              );
            } else {
              console.log('✓ [WaveLink Build]: All required frontend configuration parameters are present.');
            }
          } catch (err) {
            console.warn('[WaveLink Build Notice]: Could not verify frontend environment:', err);
          }
        },
      },
      {
        name: 'inject-sw-versioned-precache',
        apply: 'build',
        closeBundle() {
          try {
            const distDir = path.resolve(__dirname, 'dist');
            const assetsDir = path.join(distDir, 'assets');

            let hashedAssets: string[] = [];
            if (fs.existsSync(assetsDir)) {
              hashedAssets = fs
                .readdirSync(assetsDir)
                .filter((file) => /\.(?:js|mjs|css)$/i.test(file))
                .map((file) => `/assets/${file}`);
            }

            const buildVersion = `v-${Date.now().toString(36)}-${hashedAssets.length}`;

            // Stamp the primary service worker (/sw.js) with a unique cache version per build
            const primarySwPath = path.join(distDir, 'sw.js');
            if (fs.existsSync(primarySwPath)) {
              let primarySwSource = fs.readFileSync(primarySwPath, 'utf-8');
              primarySwSource = primarySwSource.replace(
                /const SW_CACHE_VERSION = '[^']*';/,
                `const SW_CACHE_VERSION = 'kelyx-sw-${buildVersion}';`
              );
              fs.writeFileSync(primarySwPath, primarySwSource, 'utf-8');
              console.log(`✓ [Kelyx Build]: Stamped dist/sw.js with version "kelyx-sw-${buildVersion}".`);
            }

            // Keep legacy firebase-messaging-sw.js stamped if present
            const swPath = path.join(distDir, 'firebase-messaging-sw.js');
            if (fs.existsSync(swPath)) {
              let swSource = fs.readFileSync(swPath, 'utf-8');
              swSource = swSource
                .replace(/'__WAVELINK_BUILD_ID__'/g, JSON.stringify(buildVersion))
                .replace(
                  /\/\*__WAVELINK_PRECACHE_ASSETS__\*\/\[\]/g,
                  JSON.stringify(hashedAssets)
                );
              fs.writeFileSync(swPath, swSource, 'utf-8');
              console.log(
                `✓ [Kelyx Build]: Versioned SW cache "${buildVersion}" with ${hashedAssets.length} hashed JS/CSS assets.`
              );
            }
          } catch (err) {
            console.warn('[Kelyx Build Notice]: Failed to inject SW precache manifest:', err);
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 650,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('node_modules/react-markdown') || id.includes('node_modules/remark') || id.includes('node_modules/micromark') || id.includes('node_modules/mdast') || id.includes('node_modules/hast')) {
              return 'vendor-markdown';
            }
            if (id.includes('node_modules/@google/genai')) {
              return 'vendor-ai';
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
