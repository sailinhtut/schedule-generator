import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { handleExtractScheduleRequest } from './api/extract-schedule.js';

function localApiPlugin() {
  return {
    name: 'local-schedule-api',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '');
      const mergedEnv = { ...process.env, ...env };
      server.middlewares.use('/api/extract-schedule', (req, res) => {
        handleExtractScheduleRequest(req, res, mergedEnv);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiPlugin()],
});
