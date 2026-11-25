import { presetWind3 } from 'unocss';
import { presetAttributify, presetTypography } from 'unocss';
import { transformerDirectives } from 'unocss';
import { defineConfig } from 'unocss';

export default defineConfig({
  presets: [presetWind3(), presetAttributify(), presetTypography()],
  content: {
    pipeline: {
      include: [
        // the default
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        // include js/ts files
        'src/**/*.{js,ts}',
      ],
    },
  },
  transformers: [
    transformerDirectives({
      applyVariable: ['--uno'],
    }),
  ],
});
