// The standalone Vite harness must transform workspace UI sources the same
// way as the extension's WXT React build (automatic JSX runtime).
export default {
  esbuild: { jsx: 'automatic', jsxImportSource: 'react' },
  resolve: { dedupe: ['react', 'react-dom'] },
};
