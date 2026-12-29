"""Local viewer for the paper: serves the viewer, paper.tex and figures, keeps the notes in notes.json, and the
owner's own rough rewrite (the side-by-side /write page) in owner_draft.json.
    python paper/serve.py        then open http://localhost:8841  (or /write for the side-by-side page)"""
import json, os, sys, time, uuid
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
NOTES = os.path.join(ROOT, 'notes.json')
DRAFT = os.path.join(ROOT, 'owner_draft.json')    # the owner's own rough text, section by section (the /write page)
PORT = int(os.environ.get('PAPER_PORT', 8841))


def load_notes():
    if not os.path.exists(NOTES):
        return []
    with open(NOTES, encoding='utf-8') as f:
        return json.load(f)


def save_notes(notes):
    tmp = NOTES + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(notes, f, ensure_ascii=False, indent=2)
    os.replace(tmp, NOTES)


def latest_mtime():
    """Newest change to the paper or its figures: the page polls this and re-renders when it moves."""
    paths = [os.path.join(ROOT, 'paper.tex')]
    fig = os.path.join(ROOT, 'figures')
    paths += [os.path.join(fig, n) for n in os.listdir(fig)] if os.path.isdir(fig) else []
    return max((os.path.getmtime(p) for p in paths if os.path.exists(p)), default=0)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ('/', '/index.html') or self.path.startswith('/?'):
            self.path = '/viewer/index.html'
        if self.path.split('?')[0] in ('/write', '/write.html'):
            self.path = '/viewer/index.html'                  # the same viewer, in side-by-side mode (it reads the path)
        if self.path == '/api/draft':
            if not os.path.exists(DRAFT):
                return self._json({})
            with open(DRAFT, encoding='utf-8') as f:
                return self._json(json.load(f))
        if self.path == '/api/mtime':
            return self._json({'mtime': latest_mtime()})
        if self.path == '/api/notes':
            return self._json(load_notes())
        return super().do_GET()

    def do_POST(self):
        if self.path == '/api/draft':
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            data['saved'] = time.strftime('%Y-%m-%d %H:%M:%S')
            tmp = DRAFT + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            os.replace(tmp, DRAFT)
            return self._json({'saved': data['saved']})
        if self.path != '/api/notes':
            return self._json({'error': 'not found'}, 404)
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        notes = load_notes()
        if data.get('op') == 'delete':
            notes = [n for n in notes if n['id'] != data['id']]
        else:
            note = data['note']
            note.setdefault('id', uuid.uuid4().hex[:8])
            note['updated'] = time.strftime('%Y-%m-%d %H:%M')
            for i, n in enumerate(notes):
                if n['id'] == note['id']:
                    note.setdefault('reply', n.get('reply', ''))
                    notes[i] = {**n, **note}
                    break
            else:
                note.setdefault('created', note['updated'])
                notes.append(note)
        save_notes(notes)
        return self._json(notes)


if __name__ == '__main__':
    print(f'paper viewer on http://localhost:{PORT}')
    sys.stdout.flush()
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
