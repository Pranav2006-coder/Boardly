import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Temporary QA-only config. It disables Firebase env loading and points to the
// isolated QA backend on port 5005. Not used by the app or production build.
export default defineConfig({
  plugins: [react()],
  envDir: false,
  server: {
    host: '127.0.0.1',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5005',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:5005',
        ws: true,
      },
    },
  },
});
