import { defineConfig } from 'wxt';
import { privateServerOrigin } from './lib/server-origin';

const serverOrigin = process.env.VITE_SERVER_ORIGIN
  ? privateServerOrigin(process.env.VITE_SERVER_ORIGIN)
  : '';

export default defineConfig({
  outDir: process.env.SHADOW_MIND_TEST_EXTENSION_OUT_DIR ?? '.output',
  manifestVersion: 3,
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ define: { 'import.meta.env.VITE_SERVER_ORIGIN': JSON.stringify(serverOrigin) } }),
  manifest: {
    name: 'Shadow Mind',
    description: 'Companion for authorized AI-assisted sessions and practice.',
    minimum_chrome_version: '116',
    icons: {
      16: 'icons/16.png',
      32: 'icons/32.png',
      48: 'icons/48.png',
      128: 'icons/128.png',
    },
    permissions: ['activeTab', 'tabCapture', 'offscreen', 'scripting', 'storage'],
    host_permissions: [serverOrigin ? `${serverOrigin}/*` : 'http://127.0.0.1/*'],
    incognito: 'not_allowed',
  },
});
