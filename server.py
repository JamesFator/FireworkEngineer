import http.server

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

if __name__ == '__main__':
    print('Starting server on http://localhost:8080 (no-cache)')
    http.server.HTTPServer(('127.0.0.1', 8080), NoCacheHandler).serve_forever()
