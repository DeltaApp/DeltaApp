// the page-scroll lock counts its holders, so a screen that is replaced by another one stays locked
import assert from 'node:assert/strict';

const classes = new Set<string>();
(globalThis as any).document = { documentElement: { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) } } };
const { lockPageScroll } = await import('../src/lib/scrollLock.ts');

{
  const unlock = lockPageScroll('dm-lock');
  assert.ok(classes.has('dm-lock'));
  unlock();
  assert.ok(!classes.has('dm-lock'), 'released');
  unlock(); // twice is harmless
  assert.ok(!classes.has('dm-lock'));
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
  const a = lockPageScroll('dm-lock');
  a();
  const b = lockPageScroll('dm-lock');
  a();
  assert.ok(classes.has('dm-lock'));
  b();
  assert.ok(!classes.has('dm-lock'));
}
{
  // the two screens lock independently
  const dm = lockPageScroll('dm-lock');
  const chat = lockPageScroll('chat-lock');
  dm();
  assert.ok(classes.has('chat-lock') && !classes.has('dm-lock'));
  chat();
}
console.log('scroll lock ok');
