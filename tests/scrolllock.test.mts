// the page-scroll lock counts its holders, so a screen that is replaced by another one stays locked
import assert from 'node:assert/strict';

const classes = new Set<string>();
(globalThis as any).document = {
  documentElement: {
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
  },
};
const { lockPageScroll } = await import('../src/lib/scrollLock.ts');

{
  const unlock = lockPageScroll('chat-lock');
  assert.ok(classes.has('chat-lock'));
  unlock();
  assert.ok(!classes.has('chat-lock'), 'released');
  unlock(); // twice is harmless
  assert.ok(!classes.has('chat-lock'));
}
{
  // the new screen mounts before the old one is destroyed
  const old = lockPageScroll('chat-lock');
  const fresh = lockPageScroll('chat-lock');
  old();
  assert.ok(classes.has('chat-lock'), 'still locked for the screen that is showing');
  fresh();
  assert.ok(!classes.has('chat-lock'));
}
{
  // a stale release must not unlock someone else's hold
  const a = lockPageScroll('chat-lock');
  a();
  const b = lockPageScroll('chat-lock');
  a();
  assert.ok(classes.has('chat-lock'));
  b();
  assert.ok(!classes.has('chat-lock'));
}
console.log('scroll lock ok');
