// Static server for the project root. node tools/serve.cjs [port]  ->  http://127.0.0.1:port/dist/index.html
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.cjs': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.json': 'application/json', '.svg': 'image/svg+xml' };
function startServer(port = 0) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      const file = path.normalize(path.join(ROOT, u));
      if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(buf);
      });
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => { const p = srv.address().port; resolve({ port: p, url: 'http://127.0.0.1:' + p, close: () => new Promise((r) => srv.close(r)) }); });
  });
}
module.exports = { startServer, ROOT };
if (require.main === module) startServer(+process.argv[2] || 8765).then((s) => console.log(s.url + '/dist/index.html'));
