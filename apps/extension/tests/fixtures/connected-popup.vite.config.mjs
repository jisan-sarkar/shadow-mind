// The standalone Vite harness must transform workspace UI sources the same
// way as the extension's WXT React build (automatic JSX runtime).
export default {
  esbuild: { jsx: 'automatic', jsxImportSource: 'react' },
  resolve: { dedupe: ['react', 'react-dom'] },
  // Prebundle every React entry point in a single deterministic optimization
  // pass before rendering workspace components. A late optimizer discovery can
  // otherwise leave ReactDOM and a hook consumer on different runtime instances.
  cacheDir: 'node_modules/.vite-connected-popup-parity',
  optimizeDeps: {
    force: true,
    noDiscovery: true,
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      '@shadow-mind/shared',
      '@shadow-mind/shared/answer-markdown',
    ],
  },
};
