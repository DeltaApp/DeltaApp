import assert from 'node:assert/strict';
import { emitter } from '../src/lib/events.ts';

const e = emitter<number>();
const a: number[] = [];
const b: number[] = [];
const offA = e.on((v) => a.push(v));
e.on((v) => b.push(v));
e.emit(1);
e.emit(1);
e.emit(2); // a burst, and the same value twice: all of it arrives
assert.deepEqual(a, [1, 1, 2]);
offA();
e.emit(3);
assert.deepEqual(a, [1, 1, 2], 'a stopped listener hears nothing more');
assert.deepEqual(b, [1, 1, 2, 3]);
const late: number[] = [];
e.on((v) => late.push(v));
assert.deepEqual(late, [], 'nothing is replayed to a late listener');

// a throwing listener does not hide the event from the rest, and its error is still reported
const c = emitter<string>();
const got: string[] = [];
c.on(() => {
  throw new Error('boom');
});
c.on((v) => got.push(v));
const reported: string[] = [];
process.once('uncaughtException', (e) => reported.push(e.message));
c.emit('x');
assert.deepEqual(got, ['x']);
await new Promise((r) => setTimeout(r, 5));
assert.deepEqual(reported, ['boom']);
console.log('events test passed');
