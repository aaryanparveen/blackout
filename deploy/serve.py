#!/usr/bin/env python3
"""Serve the built site (web/dist) on localhost, for a Cloudflare tunnel in front of it.

Hashed files under /assets/ are cached for a year; everything else revalidates, so a new
build or a changed data/*.json shows up on the next load (and the live city feed's HEAD check).
"""
import argparse
import functools
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".json": "application/json",
        ".glb": "model/gltf-binary",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
    }

    def end_headers(self):
        hashed = self.path.startswith("/assets/")
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if hashed else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def list_directory(self, path):  # no directory listings
        self.send_error(404)

    def log_message(self, *args):  # the feed polls often; keep the journal quiet
        pass


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--bind", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8130)
    p.add_argument("--dir", default="web/dist")
    a = p.parse_args()
    handler = functools.partial(Handler, directory=os.path.abspath(a.dir))
    ThreadingHTTPServer((a.bind, a.port), handler).serve_forever()
