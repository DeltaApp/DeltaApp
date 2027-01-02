"""The real app (WebKitGTK), driven by WebDriver, and the native question, answered with keys as a person would."""

import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

import net

HOME = net.OUT / 'home'  # so that the app starts without anything of ours in it
LIST = HOME / '.config/net.deltaapp/servers.json'
QUESTION = '^Connect to another server$'


def driver(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(f'http://127.0.0.1:4444{path}', data, {'Content-Type': 'application/json'}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=130) as response:
            return json.load(response)['value']
    except urllib.error.HTTPError as e:
        raise RuntimeError(json.load(e)['value']['message'][:300]) from None


def until(done, seconds=20):
    """The first result of `done` that is something, or None."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if result := done():
                return result
        except RuntimeError:
            pass  # between two pages
        time.sleep(0.1)


class App:
    def __init__(self, program, keep_list=False):
        env = {
            **os.environ,
            'HOME': str(HOME),
            # these win over HOME, and GitHub's runners set them: the app would write to the runner's own folders
            'XDG_CONFIG_HOME': str(HOME / '.config'),
            'XDG_DATA_HOME': str(HOME / '.local/share'),
            'XDG_CACHE_HOME': str(HOME / '.cache'),
            'TAURI_WEBVIEW_AUTOMATION': 'true',
            # there is no graphics card
            'WEBKIT_DISABLE_DMABUF_RENDERER': '1',
            'WEBKIT_DISABLE_COMPOSITING_MODE': '1',
        }
        HOME.mkdir(parents=True, exist_ok=True)
        if not keep_list:
            LIST.unlink(missing_ok=True)
        with open(net.OUT / 'app.log', 'w') as log:
            self.driver = subprocess.Popen(['WebKitWebDriver', '--port=4444'], env=env, stdout=log, stderr=log)
        time.sleep(1)
        options = {'webkitgtk:browserOptions': {'binary': str(Path(program).resolve()), 'args': []}}
        session = driver('POST', '/session', {'capabilities': {'alwaysMatch': options}})
        self.session = '/session/' + session['sessionId']
        driver('POST', self.session + '/timeouts', {'script': 120_000, 'pageLoad': 30_000})

    def close(self):
        try:
            driver('DELETE', self.session)
        except RuntimeError:
            pass
        self.driver.terminate()
        self.driver.wait(10)  # the next one needs the port

    def js(self, code, *args):
        return driver('POST', self.session + '/execute/sync', {'script': code, 'args': args})

    def run(self, code, *args):
        """The result of the body of an async function, or 'threw: …'."""
        script = (
            'const done = arguments[arguments.length - 1];'
            f'(async (...args) => {{ {code} }})(...arguments).then(done, (e) => done("threw: " + (e?.message || e)));'
        )
        return driver('POST', self.session + '/execute/async', {'script': script, 'args': args})

    def url(self):
        return driver('GET', self.session + '/url')

    def windows(self):
        return driver('GET', self.session + '/window/handles')

    def switch(self, window):
        driver('POST', self.session + '/window', {'handle': window})

    def ready(self):
        """Waits for the sign-in screen."""
        return until(lambda: self.js('return document.readyState === "complete" && !!document.querySelector("#login")'))

    def policy(self):
        return self.js('return document.querySelector("meta[http-equiv=content-security-policy]").content')

    def servers(self):
        return self.js('return document.querySelector("meta[name=delta-servers]").content').split()

    # ---- the commands of the app, called by a script

    def start(self, command, args):
        self.js(
            'window.answer = null;'
            'window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])'
            '.then((r) => (window.answer = { ok: r ?? null }), (e) => (window.answer = { error: e }))',
            command,
            args,
        )

    def answer(self, seconds=20):
        return until(lambda: self.js('return window.answer'), seconds)

    def invoke(self, command, args):
        self.start(command, args)
        return self.answer()

    # ---- the person

    def add(self, address, *answers):
        """Asks for a server and answers what comes up: True for yes, False for no."""
        self.start('server_add', {'address': address})
        for yes in answers:
            window = question()
            time.sleep(1.3)  # reading it: a faster yes doesn't count
            press(window, 'Tab', 'Return') if yes else press(window, 'Escape')
            until(lambda: window not in questions(), 5)
        return self.answer()


def xdotool(*args):
    return subprocess.run(['xdotool', *args], capture_output=True, text=True).stdout.split()


def questions():
    return xdotool('search', '--name', QUESTION)


def question(seconds=8):
    """The window of the native question, once it is there."""
    found = until(questions, seconds)
    return found and found[-1]


def press(window, *keys):
    xdotool('windowactivate', '--sync', window)
    for key in keys:
        time.sleep(0.2)
        xdotool('key', key)
