/** The longest a code block may take. Some languages need seconds for a few crafted lines, so this runs in a worker that can be stopped. */
const LIMIT_MS = 500;

let worker: Worker | undefined;
let queue: Promise<unknown> = Promise.resolve();
/**
 * Languages that ran into the limit: their code stays plain, or a page full of it would keep the worker busy for minutes. By the
 * name the highlighter has for them, as each can be written in many ways (`xquery`, `XQuery`, `xq`).
 */
const slow = new Set<string>();
/** Code in more colours than this stays plain too: each is an element, and a page full of them freezes it. */
const MAX_SPANS = 1000;

/** The coloured HTML of a code block: its text in `<span class="hljs-…">`s and nothing else. Undefined when it stays plain. */
export function highlight(code: string, language: string): Promise<string | undefined> {
  const job = queue.then(() => run(code, language)).catch(() => undefined); // no worker here: everything stays plain
  queue = job;
  return job;
}

function run(code: string, language: string) {
  return new Promise<string | undefined>((resolve) => {
    const w = (worker ??= new Worker(new URL('./highlight.worker.ts', import.meta.url), {
      type: 'module',
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (html?: string) => {
      clearTimeout(timer);
      resolve(
        html && onlySpans(html) && html.split('<span').length <= MAX_SPANS ? html : undefined,
      );
    };
    const drop = () => {
      w.terminate();
      worker = undefined;
      done();
    };
    w.onmessage = ({ data }) => {
      if ('html' in data) return done(data.html);
      // it begins only now: the time to load the worker does not count
      timer = setTimeout(() => {
        slow.add(data.name);
        drop();
      }, LIMIT_MS);
    };
    w.onerror = drop;
    w.postMessage({ code, language, slow: [...slow] });
  });
}

/** The code is written by other people. The highlighter escapes it, and this is what holds if it ever fails to. */
export const onlySpans = (html: string) => !/<(?!\/span>|span class="[\w -]*">)/.test(html);
