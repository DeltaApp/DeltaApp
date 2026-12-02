import { ScalarApiReference } from '@scalar/sveltekit';
import type { RequestHandler } from './$types';

const render = ScalarApiReference({
  url: 'https://raw.githubusercontent.com/DeltaApp/DeltaGO/refs/heads/feat/claude-test-rewrite/openapi.yaml',
  theme: 'mars',
  telemetry: false,
});

export const GET: RequestHandler = () => {
  return render();
};
