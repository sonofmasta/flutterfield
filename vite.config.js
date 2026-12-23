import { defineConfig } from 'vite';

const buildTag = Date.now().toString(36);

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'flutterfield-stable-assets',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          // Cache-bust stable asset paths per build without changing filenames.
          // Old cached index.html files keep resolving to files that still exist.
          return html
            .replace(/assets\/app\.js/g, `assets/app.js?v=${buildTag}`)
            .replace(/assets\/app\.css/g, `assets/app.css?v=${buildTag}`);
        },
      },
    },
  ],
  build: {
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: (assetInfo) => {
          const original = assetInfo.name || assetInfo.names?.[0] || '';
          if (original.endsWith('.css')) return 'assets/app.css';
          // Fonts and future static assets keep stable names too.
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
