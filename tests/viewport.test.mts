import assert from 'node:assert/strict';
import { appHeight } from '../src/lib/viewport.ts';

assert.equal(appHeight(800, 800), null, 'no keyboard: keep 100dvh');
assert.equal(appHeight(800, 760), null, 'a browser bar is not a keyboard');
assert.equal(appHeight(800, 480.4), 480, 'a keyboard: use what is left');
assert.equal(appHeight(800, undefined), null);
assert.equal(appHeight(800, NaN), null);
console.log('viewport test passed');
