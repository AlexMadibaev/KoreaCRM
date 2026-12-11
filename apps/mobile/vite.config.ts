import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({ define: { 'import.meta.env.VITE_MOBILE_POS': JSON.stringify('true') }, publicDir: fileURLToPath(new URL('../pos/public', import.meta.url)), optimizeDeps: { include: ['@koreacrm/search'] }, build: { commonjsOptions: { include: [/node_modules/, /packages[\\/]search[\\/]/] } } });
