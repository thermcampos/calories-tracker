import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const isDev = process.env.VITE_NGROK != undefined;
const baseUrl = isDev ? '/' : '/calories-tracker/';
console.log(`baseUrl=${baseUrl}`);

// A build without these would deploy an app that cannot reach Appwrite
const requireAppwriteEnv = () => ({
  name: 'require-appwrite-env',
  configResolved({ command, env }) {
    const missing = ['VITE_APPWRITE_ENDPOINT', 'VITE_APPWRITE_PROJECT_ID'].filter(name => !env[name]);
    if (command === 'build' && missing.length) {
      throw new Error(`Missing environment variables: ${missing.join(', ')}`);
    }
  },
});

// Content Security Policy, added to builds only: the dev server needs inline scripts and a websocket.
// GitHub Pages cannot send headers, hence a meta tag (which cannot express frame-ancestors).
const contentSecurityPolicy = () => {
  let appwriteOrigin;
  return {
    name: 'content-security-policy',
    apply: 'build',
    configResolved({ env }) {
      appwriteOrigin = new URL(env.VITE_APPWRITE_ENDPOINT).origin;
    },
    transformIndexHtml() {
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        // sweetalert and the markup use inline styles
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        `connect-src 'self' ${appwriteOrigin}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ');
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }];
    },
  };
};

export default defineConfig({
  base: baseUrl,
  include: ['src', 'vite-end.d.ts'],
  build: {
    rolldownOptions: {
      input: ['index.html', 'legal.html'],
    },
  },

  plugins: [
    requireAppwriteEnv(),
    contentSecurityPolicy(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['assets/*.png', 'assets/*.ico', 'assets/*.xml'],

      manifest: {
        id: baseUrl,
        name: 'Food Tracker - Daily Calorie Tracker',
        short_name: 'Food Tracker',
        description: 'Track your nutrition, transform your health. Monitor calories, protein, fat, carbs, and fiber for every meal.',
        theme_color: '#121212',
        background_color: '#121212',
        display: 'standalone', // CRITICAL: Enables fullscreen
        orientation: 'portrait',
        scope: baseUrl,
        start_url: baseUrl,

        icons: [
          {
            src: `${baseUrl}assets/apple-icon-180x180.png`,
            sizes: '180x180',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: `${baseUrl}assets/android-icon-192x192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: `${baseUrl}assets/android-icon-192x192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: `${baseUrl}assets/icon-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: `${baseUrl}assets/icon-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },

      workbox: {
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ],
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg}']
      },

      devOptions: {
        enabled: false, // Disable in dev to avoid warnings; test with preview mode
        type: 'module'
      }
    })
  ],
  server: {
    ...(process.env.VITE_NGROK && {
      allowedHosts: ['.ngrok-free.dev']
    })
  },
})
