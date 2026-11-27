#!/usr/bin/env python3
"""Serves the Smart Order app and a free on-device photo reader.

    python3 serve.py            -> http://localhost:8765

Static files come from app/. POST /api/read takes {"image": "data:image/...;base64,..."} and returns the
lines read by Apple's on-device text recognition (reader/read_list.swift, compiled on first use; macOS only).
GET /api/read says whether the reader is available. With plain `python3 -m http.server` the app still works;
it just has no free reader and photos need a Claude key or manual entry.

Shared orders, so Karim and Dr. Mona can use different phones (same protocol as the hosted site):
GET /api/order/<uuid> returns {state, updatedAt} ({state: null, updatedAt: 0} when new). PUT /api/order/<uuid> sends
{updatedAt, state}; it is saved only if updatedAt matches the stored one, else 409 with the stored copy. Files in .orders/.
To open it from phones on the same Wi-Fi: HOST=0.0.0.0 python3 serve.py, then use this Mac's IP address.
"""
import base64, functools, http.server, json, os, platform, re, subprocess, sys, tempfile, threading, time

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, 'app')
SRC = os.path.join(ROOT, 'reader', 'read_list.swift')
BIN = os.path.join(ROOT, 'reader', 'read_list')
PORT = int(os.environ.get('PORT', '8765'))
HOST = os.environ.get('HOST', '127.0.0.1')
ORDERS = os.path.join(ROOT, '.orders')
ORDER_ID = re.compile(r'^/api/order/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$', re.I)
LOCK = threading.Lock()


def order_path(oid):
    return os.path.join(ORDERS, oid.lower() + '.json')


def read_order(oid):
    try:
        with open(order_path(oid), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def reader():
    """Path to the compiled reader, building it if the source is newer. None when unavailable."""
    if platform.system() != 'Darwin':
        return None
    if not os.path.exists(BIN) or os.path.getmtime(BIN) < os.path.getmtime(SRC):
        r = subprocess.run(['swiftc', '-O', SRC, '-o', BIN], capture_output=True, text=True)
        if r.returncode:
            sys.stderr.write('Could not build the photo reader:\n' + r.stderr)
            return None
    return BIN


class Handler(http.server.SimpleHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/api/read':
            return self._json(200, {'available': reader() is not None, 'engine': 'apple-vision'})
        m = ORDER_ID.match(path)
        if m:
            return self._json(200, read_order(m.group(1)) or {'state': None, 'updatedAt': 0})
        if path.startswith('/api/'):
            return self._json(404, {'error': 'not found'})
        return super().do_GET()

    def do_PUT(self):
        m = ORDER_ID.match(self.path.split('?')[0])
        if not m:
            return self._json(404, {'error': 'not found'})
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n > 15_000_000:
                return self._json(413, {'error': 'Order too large'})
            body = json.loads(self.rfile.read(n) or b'{}')
            state, base = body.get('state'), body.get('updatedAt')
            if not isinstance(state, dict) or not isinstance(base, int):
                return self._json(400, {'error': 'state and updatedAt required'})
            with LOCK:
                cur = read_order(m.group(1)) or {'state': None, 'updatedAt': 0}
                if base != cur['updatedAt']:
                    return self._json(409, cur)   # someone saved first: the client takes this copy
                doc = {'state': state, 'updatedAt': max(int(time.time() * 1000), cur['updatedAt'] + 1)}
                os.makedirs(ORDERS, exist_ok=True)
                tmp = order_path(m.group(1)) + '.tmp'
                with open(tmp, 'w', encoding='utf-8') as f:
                    json.dump(doc, f, ensure_ascii=False)
                os.replace(tmp, order_path(m.group(1)))
            return self._json(200, {'updatedAt': doc['updatedAt']})
        except Exception as e:
            return self._json(500, {'error': str(e)})

    def do_POST(self):
        if self.path.split('?')[0] != '/api/read':
            return self._json(404, {'error': 'not found'})
        exe = reader()
        if not exe:
            return self._json(503, {'error': 'The on-device reader needs macOS.'})
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n > 20_000_000:
                return self._json(413, {'error': 'Photo too large'})
            data = json.loads(self.rfile.read(n) or b'{}').get('image', '')
            m = re.match(r'^data:image/([a-z+]+);base64,(.*)$', data, re.S)
            if not m:
                return self._json(400, {'error': 'Unsupported image'})
            with tempfile.NamedTemporaryFile(suffix='.' + m.group(1).replace('jpeg', 'jpg'), delete=False) as f:
                f.write(base64.b64decode(m.group(2)))
                path = f.name
            try:
                r = subprocess.run([exe, path], capture_output=True, text=True, timeout=60)
            finally:
                os.unlink(path)
            if r.returncode:
                return self._json(500, {'error': (r.stderr or 'reader failed').strip()})
            return self._json(200, json.loads(r.stdout))
        except Exception as e:  # keep the server up whatever the photo
            return self._json(500, {'error': str(e)})

    def end_headers(self):
        if not self.path.startswith('/api/'):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


if __name__ == '__main__':
    print('Photo reader:', 'Apple on-device text recognition' if reader() else 'not available (macOS only)')
    handler = functools.partial(Handler, directory=APP)
    with http.server.ThreadingHTTPServer((HOST, PORT), handler) as s:
        print(f'Smart Order on http://localhost:{PORT}')
        s.serve_forever()
