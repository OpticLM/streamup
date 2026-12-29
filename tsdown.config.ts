import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/hast/index.ts',
    'src/mermaid/index.tsx',
    'src/pele/index.tsx',
    'src/quickjs/index.ts',
  ],
  copy: ['src/styles.css'],
  format: ['esm'],
  minify: true,
  dts: true,
  treeshake: true,
  clean: true,
  outDir: 'dist',
  target: 'es2022',
  sourcemap: false,
  deps: {
    onlyBundle: false,
    neverBundle: [
      'react',
      'react-dom',
      'react/jsx-runtime',
      'mermaid',
      'pele',
      'quickjs-emscripten-core',
      '@jitl/quickjs-singlefile-browser-release-sync',
    ],
  },
  plugins: [
    // A module's source as text, as Vite's `?raw` gives it to the tests: the
    // QuickJS program loads alien-signals into its own engine.
    {
      name: 'raw',
      load(id) {
        if (!id.endsWith('?raw')) return null
        const source = readFileSync(id.slice(0, -'?raw'.length), 'utf8')
        return `export default ${JSON.stringify(source)}`
      },
    },
  ],
})
