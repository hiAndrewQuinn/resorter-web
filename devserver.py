#!/usr/bin/env python3
"""Local dev server for resorter-web.

Serves ./web with the COOP/COEP headers that webR's SharedArrayBuffer channel
needs. GitHub Pages can't set these headers, which is why the deployed site
also ships coi-serviceworker.js -- but locally it's simpler to just send them.
"""
import functools
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s\n" % (fmt % args))


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    print(f"serving {ROOT} on http://127.0.0.1:{PORT} (cross-origin isolated)")
    httpd.serve_forever()
