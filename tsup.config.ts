import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', player: 'src/player/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2020',
  platform: 'neutral',
  splitting: false,
  treeshake: true,
});
