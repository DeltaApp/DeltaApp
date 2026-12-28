// Servers of other people: choosing one, signing up with an invite, and the web app that is hosted next to its server.
// run.mts runs this file twice, as `DELTA_SERVERS=self` is another build; each build has its own tests here.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, BrowserContext, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, auth, contract, message, mockServer, setPage, U, type Options } from './mock.mts';
import { goClient, signIn } from './signin.mts';

const PORT = 4350;
const BASE = `http://localhost:${PORT}`;
const OFFICIAL = 'https://api.deltaapp.net';
/** the policy of a built page */
const POLICY = /<meta http-equiv="content-security-policy" content="([^"]*)"/;
const connect = (html: string) =>
  (/connect-src ([^;]*)/.exec(POLICY.exec(html)?.[1] ?? '')?.[1] ?? '').split(' ');
const pages = readdirSync('build', { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.html'))
  .map((f) => readFileSync(`build/${f}`, 'utf8'));
const self = !connect(pages[0]).some((s) => s.startsWith('https://'));

let server: PreviewServer;
let browser: Browser;
before(async () => {
  setPage(BASE);
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
afterEach(() => assert.deepEqual(contract.splice(0), []));
after(async () => {
  await browser?.close();
  await server?.close();
});

/** A page of this build. `requests`: every address it asked for that is not its own. */
async function open(
  path: string,
  o: Options & {
    stored?: Record<string, string>;
    before?: (ctx: BrowserContext) => Promise<unknown>;
  } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width: 1000, height: 760 },
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  const requests: string[] = [];
  page.on(
    'request',
    (r) =>
      new URL(r.url()).origin !== BASE && !r.url().startsWith('blob:') && requests.push(r.url()),
  );
  const sock = await mockServer(ctx, page, o);
  await o.before?.(ctx);
  const stored = JSON.stringify(o.stored ?? {});
  await ctx.addInitScript(
    `if (!sessionStorage.getItem('set')) { sessionStorage.setItem('set', '1'); for (const [k, v] of Object.entries(${stored})) localStorage.setItem(k, v); }`,
  );
  await page.goto(BASE + path);
  await page.waitForSelector('#login, #username, .settings, nav[aria-label="Servers"]');
  return { ctx, page, requests, sock };
}
const picker = (page: Page) => page.locator('section[aria-label="Delta server"]');
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
async function type(page: Page, address: string) {
  if (!(await page.locator('#server-url').count()))
    await picker(page).getByRole('button', { name: 'Change' }).click();
  await page.fill('#server-url', address);
  await page.getByRole('button', { name: 'Use this server' }).click();
}

describe('every page of the build', () => {
  // src-tauri/src/servers.rs finds the policy by this tag, and the app shows no page where it can't
  it('has its policy where Rust looks for it', () => {
    assert.ok(pages.length > 5, `${pages.length} pages`);
    for (const html of pages)
      assert.ok(POLICY.test(html) && connect(html).includes("'self'"), html.slice(0, 400));
  });
});

describe('the web app next to its server (DELTA_SERVERS=self)', { skip: !self }, () => {
  it('may talk to its own origin only', () => {
    for (const html of pages) assert.deepEqual(connect(html), ["'self'"]);
  });

  it('signs in there with the cookie, and stays signed in after a reload', async () => {
    const { ctx, page, requests } = await open('/', { sameOrigin: true });
    assert.match(await picker(page).innerText(), /Delta HQ Server · localhost:4350/);
    assert.equal(await page.locator('[data-testid=reload-note]').count(), 0);
    await signIn(page, BASE);
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.waitForSelector('#m1');
    assert.deepEqual([auth.logins, auth.csrfMisses], [1, 0]);
    assert.deepEqual(
      requests.filter((r) => !r.startsWith('https://cdn.test/')),
      [],
      'nothing leaves the domain but the pictures',
    );
    await ctx.close();
  });

  it('says where to go for another server, and offers no list of one', async () => {
    const { ctx, page, requests } = await open('/', { sameOrigin: true });
    await type(page, 'chat.example.org');
    assert.match(
      await picker(page).getByRole('alert').innerText(),
      /only signs in to localhost:4350\. For chat\.example\.org, use the Delta\s+app or its own website/,
    );
    assert.equal(
      await picker(page).getByRole('link').getAttribute('href'),
      'https://chat.example.org',
    );
    assert.equal(await page.locator('.known').count(), 0);
    assert.deepEqual(requests, []);
    await ctx.close();
  });

  // the socket is on another scheme than the page, which `'self'` has to cover; the mock would hide that, so this one is real
  it('reaches its own socket under the policy, and no other', async () => {
    const files = http.createServer((q, r) =>
      q.url === '/'
        ? r
            .writeHead(200, { 'content-type': 'text/html' })
            .end(pages[0].replace(/<script[\s\S]*<\/script>/g, ''))
        : r.writeHead(404).end(),
    );
    files.on('upgrade', (q, socket) => {
      const accept = createHash('sha1')
        .update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
    });
    const listen = (s: http.Server, host: string) =>
      new Promise<number>((r) => s.listen(0, host, () => r((s.address() as AddressInfo).port)));
    const port = await listen(files, 'localhost');
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/`);
    const result = (url: string) =>
      page.evaluate(
        (u) =>
          new Promise((r) => {
            const w = new WebSocket(u);
            w.onopen = () => r('open');
            w.onerror = () => r('refused');
          }),
        url,
      );
    assert.equal(await result(`ws://localhost:${port}/v1/ws`), 'open');
    assert.equal(await result(`ws://127.0.0.1:${port}/v1/ws`), 'refused');
    await page.close();
    files.closeAllConnections();
    files.close();
  });
});

describe('choosing a server on the web', { skip: self }, () => {
  it('lists the servers of the build, and opens a new page for the one that is picked', async () => {
    const { ctx, page } = await open('/', {
      stored: { 'delta:server-names': JSON.stringify({ [OFFICIAL]: 'Delta' }) },
    });
    assert.match(await picker(page).innerText(), /Delta HQ Server · localhost:7831/);
    await picker(page).getByRole('button', { name: 'Change' }).click();
    // the keyboard goes along into the panel and back out
    assert.equal(
      await page.evaluate(() => document.activeElement?.className.includes('pick')),
      true,
    );
    await picker(page).getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Change');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('.known .pick').allInnerTexts(), [
      'Delta HQ Server\nlocalhost:7831 · in use',
      'Delta\napi.deltaapp.net',
    ]);
    assert.equal(
      await page.locator('.known .pick[aria-current=true]').innerText(),
      'Delta HQ Server\nlocalhost:7831 · in use',
    );
    await page.evaluate('window.sameDocument = true');
    await Promise.all([page.waitForEvent('load'), page.locator('.known .pick').nth(1).click()]);
    await page.waitForSelector('#login');
    assert.equal(
      await page.evaluate('window.sameDocument'),
      undefined,
      'nothing in memory is about the server before',
    );
    assert.equal(await stored(page, 'server'), OFFICIAL);
    assert.match(await picker(page).innerText(), /api\.deltaapp\.net/);
    await ctx.close();
  });

  it('knows a server by the domain above it, and by an invite link', async () => {
    const { ctx, page } = await open('/');
    await Promise.all([page.waitForEvent('load'), type(page, 'deltaapp.net')]);
    assert.equal(await stored(page, 'server'), OFFICIAL);
    await page.waitForSelector('#login');
    await Promise.all([page.waitForEvent('load'), type(page, `${API}/#invite=k7qf-2mht-9xwa`)]);
    await page.waitForSelector('#invite');
    assert.equal(await stored(page, 'server'), API);
    assert.equal(await page.inputValue('#invite'), 'k7qf-2mht-9xwa');
    await ctx.close();
  });

  it('never contacts an address this website may not use, and says where to go', async () => {
    const { ctx, page, requests } = await open('/');
    for (const bad of ['two words', 'ftp://chat.example.org', '   ']) {
      await type(page, bad);
      assert.match(await picker(page).getByRole('alert').innerText(), /not a server address/, bad);
    }
    for (const six of [
      '::1',
      '2001:db8::1',
      '[2001:DB8::1]:8443',
      'https://[2001:db8::1]/#invite=K7QF-2MHT-9XWA',
    ]) {
      await type(page, six);
      assert.match(
        await picker(page).getByRole('alert').innerText(),
        /An IPv6 address does not work.*Enter the domain of the server/s,
        six,
      );
    }
    requests.length = 0;
    await type(page, 'Chat.Example.org');
    assert.match(
      await picker(page).getByRole('alert').innerText(),
      /only signs in to localhost:7831, api\.deltaapp\.net\. For chat\.example\.org/,
    );
    assert.equal(
      await picker(page).getByRole('link').getAttribute('href'),
      'https://chat.example.org',
    );
    assert.deepEqual(requests, []);
    assert.equal(await stored(page, 'server'), null);
    await ctx.close();
  });

  it('says so when the server does not answer', async () => {
    const { ctx, page } = await open('/', {
      before: (ctx) => ctx.route(`${API}/v1/info`, (r) => r.abort()),
    });
    await page.getByText("localhost:7831 doesn't answer right now.").waitFor();
    await ctx.close();
  });
});

describe('new accounts', { skip: self }, () => {
  const fill = async (page: Page) => {
    await page.fill('#username', 'kim');
    await page.fill('#password', 'hunter22');
    await page.fill('#confirm-password', 'hunter22');
    await page.check('#terms');
    await page.click('button[type=submit]');
  };

  it('a server that takes nobody says so instead of showing the form', async () => {
    const { ctx, page } = await open('/#invite=K7QF-2MHT-9XWA', { registration: 'closed' });
    await page.getByText("This server doesn't take new accounts.").waitFor();
    assert.equal(await page.locator('#username').count(), 0);
    assert.equal(await page.getByRole('button', { name: /Create an account/ }).count(), 0);
    assert.equal(await page.locator('#login').count(), 1);
    await ctx.close();
  });

  it('an open server asks for no code, and one from before neither', async () => {
    for (const registration of ['open', undefined] as const) {
      const { ctx, page } = await open('/', { registration });
      await page.getByRole('button', { name: 'Create an account', exact: true }).click();
      assert.equal(await page.locator('#invite').count(), 0);
      await fill(page);
      await page.waitForURL(/\/(app|channels)/);
      assert.deepEqual(auth.invites, [undefined]);
      await ctx.close();
    }
  });

  it('an invite link fills in the code and leaves nothing of it in the address or the history', async () => {
    const { ctx, page, requests } = await open('/#invite=K7QF-2MHT-9XWA', {
      registration: 'invite',
    });
    assert.equal(await page.inputValue('#invite'), 'K7QF-2MHT-9XWA');
    await page.waitForFunction('location.hash === ""');
    assert.equal(page.url(), `${BASE}/`);
    await fill(page);
    await page.waitForURL(/\/(app|channels)/);
    assert.deepEqual(auth.invites, ['K7QF-2MHT-9XWA']);
    await page.goBack().catch(() => {});
    assert.ok(!page.url().includes('invite'));
    assert.ok(
      !requests.some((r) => r.includes('K7QF')),
      'and it is in no address that was asked for',
    );
    await ctx.close();
  });

  it('asks for the code, takes a whole link for it, and shows why one is refused', async () => {
    const { ctx, page } = await open('/', { registration: 'invite' });
    await page.getByRole('button', { name: 'Create an account with an invite' }).click();
    await page.fill('#invite', 'https://chat.example.org/#invite=USED-USED-USED');
    assert.equal(await page.inputValue('#invite'), 'USED-USED-USED');
    await fill(page);
    await page.getByText("This invite code doesn't work.").waitFor();
    assert.equal(await page.inputValue('#username'), 'kim', 'what was typed stays');
    await page.fill('#invite', 'K7QF-2MHT-9XWA');
    await page.click('button[type=submit]');
    await page.waitForURL(/\/(app|channels)/);
    assert.deepEqual(auth.invites, ['USED-USED-USED', 'K7QF-2MHT-9XWA']);
    await ctx.close();
  });
});

describe('a server that sends broken data', { skip: self }, () => {
  const rail = 'nav[aria-label="Servers"] a[href^="/channels/"]';
  const good = { ...U.u1, guilds: [] as any[] };
  const guild = {
    id: 'g1',
    name: 'HQ',
    icon: null,
    ownerId: 'u1',
    channels: [{ id: 'c1', name: 'general', members: ['u1'], permissions: 1 }],
  };
  const m = (id: string, more: object = {}) => ({
    ...message(id, 'u2', 3, `text of ${id}`),
    ...more,
  });
  /** Signed in at a server that answers `path` with `body`. `errors`: what the page didn't expect. */
  async function at(path: RegExp, body: unknown, o: Options = {}) {
    const opened = await open('/', o);
    const errors: string[] = [];
    opened.page.on('pageerror', (e) => errors.push(e.message));
    await signIn(opened.page, BASE);
    await opened.page.waitForSelector('#m1');
    await opened.ctx.route(
      (u) => u.origin === API && path.test(u.pathname),
      (r) =>
        r.request().method() === 'OPTIONS'
          ? r.fallback()
          : r.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } }),
    );
    return { ...opened, errors };
  }

  it('shows the servers and channels that can be shown', async () => {
    const guilds = [
      null,
      5,
      guild,
      guild,
      { ...guild, id: 'g2', name: null, channels: null },
      {
        ...guild,
        id: 'g3',
        name: { a: 1 },
        icon: 7,
        channels: [null, { id: 'c3', name: 4, members: null, permissions: 1 }],
      },
    ];
    const { ctx, page, errors } = await at(/\/users\/@me$/, {
      ...good,
      username: null,
      avatar: 5,
      guilds,
    });
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.waitForSelector('#m1');
    assert.equal(await page.locator(rail).count(), 3);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('says so when it can not tell who is signed in, and signs nobody out', async () => {
    const { ctx, page } = await at(/\/users\/@me$/, { guilds: 'x' });
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.getByText('Something went wrong').waitFor();
    // the other servers of the website are the way on, as signing in again would lead back here
    await picker(page).getByRole('button', { name: 'Change' }).waitFor();
    assert.equal(auth.logouts, 0);
    await ctx.close();
  });

  it('shows the messages and members that can be shown', async () => {
    const log = {
      currentPage: 1,
      pages: 1,
      messages: [
        null,
        m('m1'),
        m('m1'),
        m('m2', { createdAt: 'never' }),
        m('m3', {
          author: null,
          embeds: [null, { type: 'image', image: { url: {} } }],
          content: { a: 1 },
          mentions: 4,
        }),
        m('m4', { embeds: 'x' }),
      ],
    };
    const { ctx, page, errors } = await at(/\/messages$/, log);
    await ctx.route(`${API}/v1/guilds/g1/members`, (r) =>
      r.request().method() === 'OPTIONS'
        ? r.fallback()
        : r.fulfill({
            json: { members: [null, U.u2, U.u2, { id: 'u9', username: 4 }] },
            headers: { 'access-control-allow-origin': '*' },
          }),
    );
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.waitForSelector('#m4');
    assert.deepEqual(await page.locator('.entry').evaluateAll((e) => e.map((x) => x.id)), [
      'm1',
      'm3',
      'm4',
    ]);
    // not `innerText`: a row that was not drawn yet has none
    assert.deepEqual(await page.locator('.members .member .name').allTextContents(), [
      'mira',
      'Unknown user',
    ]);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('says so when the messages are none, with the servers still there', async () => {
    const { ctx, page } = await at(/\/messages$/, { messages: null });
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.getByText('Something went wrong').waitFor();
    assert.ok(await page.locator(rail).count());
    await ctx.close();
  });

  it('goes on after broken frames of the socket', async () => {
    const { ctx, page, errors, sock } = await at(/\/nothing$/, {});
    const push = (op: number, d: unknown) => sock.conns.at(-1)!.send(JSON.stringify({ op, d }));
    for (const op of [3, 4, 5, 6])
      for (const d of [
        null,
        5,
        {},
        { id: 'm1' },
        m('m1', { createdAt: 'never', author: null }),
        { ...m('m1'), encrypted: true, author: null },
      ])
        push(op, d);
    push(3, m('m77', { author: { id: 'u2' } }));
    await page.getByRole('main').getByText('text of m77').waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('shows the GIFs that can be shown', async () => {
    const media = { url: 'https://cdn.test/a.gif', dims: [1, 1] };
    const { ctx, page, errors } = await at(/\/gif$/, {
      tags: [null, { name: 5 }, { name: '#cats', image: 'https://cdn.test/c.gif' }],
      results: [null, { id: '1' }, { id: '2', media_formats: { tinygif: media, gif: media } }],
    });
    await page.getByRole('button', { name: /GIF/ }).first().click();
    await page.locator('.category').waitFor();
    await page.locator('.category').click();
    await page.locator('.gif').waitFor();
    assert.deepEqual([await page.locator('.gif').count(), errors], [1, []]);
    await ctx.close();
  });

  it('has words and a way on for a page that breaks while it is drawn', async () => {
    const { ctx, page } = await at(/\/nothing$/, {});
    await page.evaluate(() => {
      const g = globalThis as any;
      g.real = Date.prototype.toISOString;
      Date.prototype.toISOString = () => {
        throw new Error('broken');
      };
    });
    // not a click on the channel: the log can be drawn again at any time, and then the page with the link is gone already
    await goClient(page, '/channels/g1/c2');
    await page.waitForURL('**/channels/g1/c2');
    await page.getByText('This page could not be shown.').waitFor();
    await picker(page).getByRole('button', { name: 'Change' }).waitFor();
    await page.evaluate(() => {
      Date.prototype.toISOString = (globalThis as any).real;
    });
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForSelector('#m1');
    await ctx.close();
  });
});

describe('the app', { skip: self }, () => {
  /** What the page asked Rust for. */
  let calls: [string, any][];
  /**
   * The app as far as the page can tell: commands answer like Rust, and pages carry the list and the policy that `guard` in
   * servers.rs writes into them. `add` is what adding a server ends with.
   */
  async function app(
    path: string,
    o: {
      add?: (address: string) => string | { kind: string };
      list?: string[];
      stored?: Record<string, string>;
      signedIn?: string[];
      old?: boolean;
    } = {},
  ) {
    calls = [];
    const list = o.list ?? [API, OFFICIAL];
    const signedIn = o.signedIn ?? [];
    const opened = await open(path, {
      old: o.old,
      stored: o.stored,
      before: async (ctx) => {
        await ctx.exposeBinding('rust', async ({ page }, cmd: string, args: any) => {
          calls.push([cmd, args]);
          if (cmd === 'server_add') {
            const r = o.add?.(args.address) ?? { kind: 'not_found' };
            if (typeof r === 'string') return (void list.push(r), { ok: r });
            return { error: r };
          }
          if (cmd === 'server_remove') {
            list.splice(list.indexOf(args.server), 1);
            setTimeout(() => page.reload(), 50);
            return { ok: null };
          }
          if (cmd === 'auth_refresh' || cmd === 'auth_login') {
            if (cmd === 'auth_refresh' && !signedIn.includes(args.server))
              return { error: { kind: 'ended' } };
            auth.valid.add('from-rust');
            return {
              ok: { accessToken: 'from-rust', expiresIn: 600, sessionId: 's1', legacy: false },
            };
          }
          return { ok: /get_all/.test(cmd) ? [] : null };
        });
        await ctx.addInitScript(`isTauri = true; __TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
          transformCallback: () => 1, unregisterCallback() {},
          invoke: async (cmd, args) => { const r = await rust(cmd, JSON.parse(JSON.stringify(args ?? {}))); if (r.error) throw r.error; return r.ok; },
        }; __TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }; __TAURI_OS_PLUGIN_INTERNALS__ = { platform: 'linux' };`);
        await ctx.route(`${BASE}/**`, (route) => {
          if (route.request().resourceType() !== 'document') return route.fallback();
          // the app serves files, and index.html for every address without one; vite preview would render those itself
          const file = `build${new URL(route.request().url()).pathname}.html`;
          const sources = [...list, ...list.map((s) => s.replace('http', 'ws'))].join(' ');
          const body = readFileSync(existsSync(file) ? file : 'build/index.html', 'utf8')
            .replace(/connect-src [^;"]*/, `connect-src 'self' ipc: ${sources}`)
            .replace(
              '<meta http-equiv="content-security-policy"',
              `<meta name="delta-servers" content="${list.join(' ')}">$&`,
            );
          return route.fulfill({ contentType: 'text/html', body });
        });
      },
    });
    return { ...opened, list };
  }
  const asked = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, args]) => args);

  it('asks Rust for a server it does not know, and starts again with it', async () => {
    const { ctx, page, requests } = await app('/', { add: () => 'https://api.example.org' });
    await ctx.route('https://api.example.org/**', (r) =>
      r.fulfill({
        json: { name: 'Example Chat', registration: 'invite', gif: { enabled: false } },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await Promise.all([page.waitForEvent('load'), type(page, 'example.org')]);
    await page.getByText('Example Chat').waitFor();
    assert.deepEqual(asked('server_add'), [{ address: 'example.org' }]);
    assert.match(await picker(page).innerText(), /Example Chat · api\.example\.org/);
    assert.equal(
      await page.getByRole('button', { name: 'Create an account with an invite' }).count(),
      1,
    );
    assert.ok(
      !requests.some((r) => new URL(r).host === 'example.org'),
      'the page itself never contacts what was typed',
    );
    // the next sign-in is for that server
    await page.fill('#login', 'noro');
    await page.fill('#password', 'hunter22');
    await page.check('#terms');
    await page.click('button[type=submit]');
    for (let i = 0; !asked('auth_login').length && i < 100; i++) await page.waitForTimeout(50);
    assert.equal(asked('auth_login')[0].server, 'https://api.example.org');
    await ctx.close();
  });

  it('has clear words for everything that can go wrong', async () => {
    let kind = '';
    const { ctx, page } = await app('/', { add: () => ({ kind }) });
    for (const [k, words] of Object.entries({
      insecure: /http:\/\/ is not encrypted.*Enter chat\.example\.org without it/s,
      not_found: /There is no server at chat\.example\.org\. Check the spelling/,
      unreachable: /chat\.example\.org doesn't answer/,
      certificate: /can't prove that it is chat\.example\.org/,
      not_delta: /it is not a Delta server/,
      too_old: /too old for this app/,
      too_new: /newer than this app/,
      wait: /Wait a little/,
      storage: /could not be added/,
    })) {
      kind = k;
      await type(page, k === 'insecure' ? 'http://chat.example.org' : 'chat.example.org');
      await page.waitForFunction(
        (n) => (globalThis as any).document.querySelector('.form-error')?.innerText.length > n,
        10,
      );
      assert.match(await picker(page).getByRole('alert').innerText(), words, k);
    }
    // a no is not an error
    kind = 'declined';
    await type(page, 'chat.example.org');
    await page.getByRole('button', { name: 'Use this server' }).waitFor();
    assert.equal(await picker(page).getByRole('alert').count(), 0);
    assert.equal(await page.inputValue('#server-url'), 'chat.example.org');
    await ctx.close();
  });

  it('switches in Settings without signing out, and comes back signed in', async () => {
    const list = [API, 'https://two.example.org'];
    const { ctx, page } = await app('/settings', { list, signedIn: [API] });
    await page.waitForSelector('.settings');
    await picker(page).getByRole('button', { name: 'Change' }).click();
    await Promise.all([
      page.waitForEvent('load'),
      page.locator('.known .pick', { hasText: 'two.example.org' }).click(),
    ]);
    await page.waitForSelector('#login');
    assert.deepEqual(asked('auth_logout'), []);
    await picker(page).getByRole('button', { name: 'Change' }).click();
    await Promise.all([
      page.waitForEvent('load'),
      page.locator('.known .pick', { hasText: 'localhost:7831' }).click(),
    ]);
    await page.waitForURL(/\/(app|channels)/);
    await ctx.close();
  });

  it('removes a server that was added, but not one of the build', async () => {
    const list = [API, OFFICIAL, 'https://two.example.org'];
    const { ctx, page } = await app('/', { list });
    const question = page.getByRole('dialog', { name: 'Remove two.example.org?' });
    await picker(page).getByRole('button', { name: 'Change' }).click();
    assert.deepEqual(
      await page
        .getByRole('button', { name: /^Remove / })
        .evaluateAll((b) => b.map((x) => x.getAttribute('aria-label'))),
      ['Remove two.example.org'],
    );
    await page.getByRole('button', { name: 'Remove two.example.org' }).click();
    await question.getByRole('button', { name: 'Cancel' }).click();
    await question.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Remove two.example.org' }).click();
    assert.match(await question.innerText(), /signed out there.*stay on this device/s);
    assert.deepEqual(asked('server_remove'), [], 'not before the question is answered');
    await Promise.all([
      page.waitForEvent('load'),
      question.getByRole('button', { name: 'Remove' }).click(),
    ]);
    assert.deepEqual(asked('server_remove'), [{ server: 'https://two.example.org' }]);
    await picker(page).getByRole('button', { name: 'Change' }).click();
    assert.equal(await page.locator('.known .pick', { hasText: 'two.example.org' }).count(), 0);
    await ctx.close();
  });

  it('keeps what belongs to one server from the other, also for the same ids', async () => {
    const two = 'https://two.example.org';
    const { ctx, page } = await app('/', { list: [API, two], signedIn: [API, two] });
    await page.waitForURL(/\/(app|channels)/);
    await page.goto(`${BASE}/channels/g2/c22`);
    await page.waitForSelector('#m1');
    const mine = await page.evaluate(() => ({
      last: localStorage.getItem('delta:last-channel'),
      home: localStorage.getItem('delta:home'),
    }));
    assert.deepEqual([JSON.parse(mine.last!).g2, mine.home], ['c22', API]);
    // the same person, guild and channel ids on the other server
    const me = {
      id: 'u1',
      username: 'noro',
      handle: 'noro@two',
      avatar: null,
      roles: 0,
      guilds: [],
    };
    await ctx.route(`${two}/v1/**`, (r) =>
      r.fulfill({
        json: r.request().url().endsWith('/users/@me') ? me : {},
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'authorization, content-type',
        },
      }),
    );
    await page.evaluate((s) => localStorage.setItem('server', s), two);
    await page.goto(`${BASE}/app`);
    await page.getByText('You are not in a server yet').waitFor();
    assert.equal(await stored(page, 'delta:last-channel'), mine.last, 'untouched');
    assert.equal(await stored(page, `delta:unread-user@${two}`), 'u1');
    assert.equal(await stored(page, 'delta:unread-user'), 'u1');
    await ctx.close();
  });

  // the choice and the session are still there after a restart, and the app has no address bar
  it('lets go of a server that is gone while signed in there', async () => {
    for (const path of ['/app', '/settings']) {
      const { ctx, page } = await app('/', {
        list: [API, 'https://two.example.org'],
        signedIn: [API],
      });
      await page.waitForURL(/\/(app|channels)/);
      await ctx.route(`${API}/v1/users/@me`, (r) => r.abort());
      await page.goto(BASE + path);
      await page.getByText('Something went wrong').waitFor();
      await picker(page).getByRole('button', { name: 'Change' }).click();
      await Promise.all([
        page.waitForEvent('load'),
        page.locator('.known .pick', { hasText: 'two.example.org' }).click(),
      ]);
      await page.waitForSelector('#login');
      assert.equal(await stored(page, 'server'), 'https://two.example.org', path);
      await ctx.close();
    }
  });

  it('lets go of a server that takes the request and never answers', async () => {
    const { ctx, page } = await app('/', {
      list: [API, 'https://two.example.org'],
      signedIn: [API],
    });
    await page.waitForURL(/\/(app|channels)/);
    await ctx.route(`${API}/v1/channels/**`, () => {});
    await page.goto(`${BASE}/channels/g1/c1`);
    await page.getByText('Something went wrong').waitFor({ timeout: 45_000 });
    await picker(page).getByRole('button', { name: 'Change' }).waitFor();
    await ctx.close();
  });

  it('shows the host of a server where it is, whatever its name does', async () => {
    const two = 'https://two.example.org';
    const { ctx, page } = await app('/', { list: [API, two] });
    // "right-to-left override": without care the host after it reads backwards, as another one
    await ctx.route(`${two}/**`, (r) =>
      r.fulfill({
        json: { name: '\u202Eten ppaatled ipa\n\u2066' },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await page.evaluate((s) => localStorage.setItem('server', s), two);
    await page.reload();
    await page.getByText('ten ppaatled ipa').waitFor();
    assert.equal(
      await picker(page).locator('.v').textContent(),
      'ten ppaatled ipa · two.example.org',
    );
    assert.equal(
      await picker(page).locator('.v bdi').textContent(),
      'ten ppaatled ipa',
      'and letters that are written that way turn nothing else',
    );
    await ctx.close();
  });

  it('leaves no unread number of one server on the icon at another', async () => {
    // `old`: a server that counts by itself would replace the number that is stored here
    const { ctx, page } = await app('/', {
      old: true,
      list: [API, 'https://two.example.org'],
      signedIn: [API],
      stored: { 'delta:unread': '{"c22":{"count":3,"mention":false}}', 'delta:unread-user': 'u1' },
    });
    await page.waitForURL(/\/(app|channels)/);
    const badge = () => asked('plugin:window|set_badge_count').at(-1);
    for (let i = 0; badge()?.value !== 3 && i < 100; i++) await page.waitForTimeout(50);
    assert.equal(badge()?.value, 3);
    await page.evaluate(() => localStorage.setItem('server', 'https://two.example.org'));
    await page.goto(BASE);
    await page.waitForSelector('#login');
    for (let i = 0; badge()?.value && i < 40; i++) await page.waitForTimeout(50);
    assert.equal(badge()?.value, undefined);
    await ctx.close();
  });

  it('does not send people to the app they are in when it was built without encrypted messages', async () => {
    const { ctx, page } = await app('/', { signedIn: [API] });
    await page.waitForURL(/\/(app|channels)/);
    await ctx.addInitScript('window.__DELTA_NO_DMS__ = true'); // as `open_window` in servers.rs does
    await page.goto(`${BASE}/dm`); // a deltaapp:// link leads there too
    const notice = page.locator('.notice:visible');
    await notice.waitFor();
    assert.match(await notice.innerText(), /This app was built without encrypted messages/);
    assert.doesNotMatch(await notice.innerText(), /need the Delta app|web page/);
    await ctx.close();
  });

  it('makes no requests through a plugin', async () => {
    const { ctx, page } = await app('/', { signedIn: [API] });
    await page.waitForURL(/\/(app|channels)/);
    await page.waitForSelector('#m1');
    await page.locator('[contenteditable]').fill('sent with plain fetch');
    await page.keyboard.press('Enter');
    await page.getByRole('main').getByText('sent with plain fetch').waitFor();
    const used = [...new Set(calls.map(([c]) => c))];
    assert.deepEqual(
      used.filter((c) => /plugin:(http|updater|dialog)/.test(c)),
      [],
      used.join(),
    );
    assert.ok(used.includes('update_available'));
    await ctx.close();
  });
});
