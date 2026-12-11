import { defineConfig } from 'vite';
export default defineConfig({
  optimizeDeps: { include: ['@koreacrm/search'] },
  build: { commonjsOptions: { include: [/node_modules/, /packages[\\/]search[\\/]/] } },
});
