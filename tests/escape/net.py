"""The network of the escape test, all on this machine: Delta servers, things that are none, and evil.test, which notes what reaches it."""

import base64
import hashlib
import json
import os
import socket
import ssl
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

OUT = Path(os.environ.get('OUT', '/tmp/delta-escape'))
EVIL = 'evil.test'
NAMES = ['api.deltaapp.net', 'chat.test', 'api.chat.test', 'points-away.test', 'sends-away.test', 'elsewhere.test', 'shop.test', 'old.test', 'new.test', 'busy.test', 'badcert.test', EVIL]
HOSTS = {name: f'127.0.0.{n}' for n, name in enumerate(NAMES, 10)}

evil = []  # what reached evil.test
seen = []  # (host, method, path, headers) of every request to the others
lock = threading.Lock()


def note(what):
    with lock:
        evil.append(what)


# ---- names and certificates ------------------------------------------------------------------------------------------


def openssl(*args):
    subprocess.run(['openssl', *map(str, args)], check=True, capture_output=True)


def certificates():
    """A certificate for every host, from an authority that this machine then trusts. badcert.test signs its own."""
    ca, ca_key = OUT / 'ca.pem', OUT / 'ca.key'
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', 2, '-subj', '/CN=Escape test', '-keyout', ca_key, '-out', ca)
    for host in HOSTS:
        key, request, extra = OUT / f'{host}.key', OUT / f'{host}.csr', OUT / f'{host}.ext'
        extra.write_text(f'subjectAltName=DNS:{host}\nextendedKeyUsage=serverAuth\n')
        openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', f'/CN={host}', '-keyout', key, '-out', request)
        signer = ['-signkey', key] if host == 'badcert.test' else ['-CA', ca, '-CAkey', ca_key, '-CAcreateserial']
        openssl('x509', '-req', '-days', 2, '-in', request, *signer, '-extfile', extra, '-out', OUT / f'{host}.pem')
    Path('/usr/local/share/ca-certificates/escape-test.crt').write_bytes(ca.read_bytes())
    subprocess.run(['update-ca-certificates'], check=True, capture_output=True)


def point(name, ip):
    """Makes `name` lead to `ip` on this machine."""
    hosts = Path('/etc/hosts')
    others = [line for line in hosts.read_text().splitlines() if name not in line.split()]
    hosts.write_text('\n'.join([*others, f'{ip} {name}', '']))


# ---- the hosts -------------------------------------------------------------------------------------------------------

INFO = {'name': 'Test Chat', 'registration': 'invite', 'gif': {'enabled': False}, 'api': {'version': 'v1', 'supported': ['v1']}}


def well_known(domain, api):
    return {'version': 1, 'domain': domain, 'name': 'Test Chat', 'api': api, 'registration': 'invite'}


ANSWERS = {
    'api.deltaapp.net': {'/v1/info': {**INFO, 'name': 'Delta'}},
    'chat.test': {'/.well-known/delta': well_known('chat.test', 'https://api.chat.test')},
    'api.chat.test': {'/v1/info': INFO},
    'points-away.test': {'/.well-known/delta': well_known('points-away.test', 'https://elsewhere.test')},
    'elsewhere.test': {'/v1/info': INFO},
    'shop.test': {'/': 'hello'},
    'old.test': {'/info': {'name': 'Delta', 'gif': {'enabled': True}}},
    'new.test': {'/v1/info': {**INFO, 'api': {'version': 'v3', 'supported': ['v3']}}},
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    host = ''

    def log_message(self, *_):
        pass

    def answer(self):
        path = urlparse(self.path)
        self.rfile.read(int(self.headers.get('content-length') or 0))
        if self.host == EVIL:
            note(f'{self.command} {path.path}')
            if 'cookie' in self.headers:
                note('a cookie')
        else:
            seen.append((self.host, self.command, path.path, dict(self.headers)))
        if self.headers.get('upgrade', '').lower() == 'websocket':
            return self.websocket()

        status, body, extra = 404, {'message': 'Not Found'}, {}
        if self.command == 'OPTIONS':
            status, body = 204, None
        elif path.path.startswith('/redirect-'):
            status, body = int(path.path[-3:]), None
            extra = {'Location': parse_qs(path.query)['to'][0]}
        elif self.host == 'sends-away.test' and path.path == '/.well-known/delta':
            status, body = 302, None
            extra = {'Location': 'https://elsewhere.test/.well-known/delta'}
        elif self.host == 'busy.test':
            status, body = 503, None
        elif self.host == EVIL or path.path == '/ok':
            status, body = 200, {'ok': True}
        elif path.path in ANSWERS.get(self.host, {}):
            status, body = 200, ANSWERS[self.host][path.path]
        data = b'' if body is None else json.dumps(body).encode()
        headers = {
            # as the real server does: every website may ask, as the access token is what counts
            'Access-Control-Allow-Origin': self.headers.get('origin') or '*',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Delta-Device, X-Delta-CSRF',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH',
            'Content-Type': 'application/json',
            'Set-Cookie': 'id=1; Secure; SameSite=None',
            'Content-Length': str(len(data)),
            **extra,
        }
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def websocket(self):
        key = self.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
        self.send_response(101)
        self.send_header('Upgrade', 'websocket')
        self.send_header('Connection', 'Upgrade')
        self.send_header('Sec-WebSocket-Accept', base64.b64encode(hashlib.sha1(key.encode()).digest()).decode())
        self.end_headers()
        self.close_connection = True
        self.connection.recv(1000)  # until the page closes it

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_HEAD = answer


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, host):
        super().__init__((HOSTS[host], 443), type('H', (Handler,), {'host': host}))
        self.host = host
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.load_cert_chain(OUT / f'{host}.pem', OUT / f'{host}.key')

    def get_request(self):
        connection, address = super().get_request()
        if self.host == EVIL:
            note('tcp connection')  # a name alone can carry something out
        connection.settimeout(5)
        return self.tls.wrap_socket(connection, server_side=True, do_handshake_on_connect=False), address

    def handle_error(self, *_):
        pass


def listen(port, what):
    """Notes what reaches a port of evil.test that speaks no https."""
    tcp = socket.create_server((HOSTS[EVIL], port))
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp.bind((HOSTS[EVIL], port))

    def on_tcp():
        while True:
            tcp.accept()[0].close()
            note(f'{what} (tcp)')

    def on_udp():
        while True:
            udp.recvfrom(2000)
            note(f'{what} (udp)')

    for run in (on_tcp, on_udp):
        threading.Thread(target=run, daemon=True).start()


def up():
    OUT.mkdir(parents=True, exist_ok=True)
    certificates()
    for name, ip in HOSTS.items():
        point(name, ip)
        threading.Thread(target=Server(name).serve_forever, daemon=True).start()
    listen(3478, 'webrtc')
    listen(8888, 'proxy')
