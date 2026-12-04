import { commands } from './lib/commands';
import { defineConfig } from 'wxt';
import { privateServerOrigin } from './lib/server-origin';

const serverOrigin = process.env.VITE_SERVER_ORIGIN
  ? privateServerOrigin(process.env.VITE_SERVER_ORIGIN)
  : '';
const devApiUrl = process.env.SHADOW_MIND_DEV_API_URL;
const devApi = devApiUrl ? new URL(devApiUrl) : undefined;
if (
  devApi &&
  (devApi.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(devApi.hostname))
)
  throw new Error('The supervised development backend must use loopback HTTP.');

export default defineConfig({
  outDir: process.env.SHADOW_MIND_TEST_EXTENSION_OUT_DIR ?? '.output',
  manifestVersion: 3,
  modules: ['@wxt-dev/module-react'],
  vite: ({ mode }) => ({
    define: {
      'import.meta.env.VITE_SERVER_ORIGIN': JSON.stringify(serverOrigin),
      'import.meta.env.VITE_SUPERVISED_API_URL': JSON.stringify(
        mode === 'development' ? (devApi?.origin ?? '') : '',
      ),
    },
  }),
  manifest: ({ mode }) => ({
    name: 'Shadow Mind',
    description: 'Companion for authorized AI-assisted sessions and practice.',
    minimum_chrome_version: '116',
    icons: {
      16: 'icons/16.png',
      32: 'icons/32.png',
      48: 'icons/48.png',
      128: 'icons/128.png',
    },
    permissions: ['activeTab', 'tabCapture', 'offscreen', 'scripting', 'storage', 'contextMenus'],
    host_permissions: [
      mode === 'development' && devApi
        ? `http://${devApi.hostname}/*`
        : serverOrigin
          ? `${serverOrigin}/*`
          : 'http://127.0.0.1/*',
    ],
    commands: Object.fromEntries(
      Object.entries(commands).map(([id, command]) => [
        id,
        {
          description: command.description,
          ...('key' in command && { suggested_key: { default: command.key } }),
        },
      ]),
    ),
    incognito: 'not_allowed',
  }),
});
