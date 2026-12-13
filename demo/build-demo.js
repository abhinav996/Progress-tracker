// Builds dist/demo.html: one self-contained page (frontend + in-browser demo backend)
// that can be hosted on any static host. Run: node demo/build-demo.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let html = read('public/index.html');
const css = read('public/styles.css') + `
.demo-banner { background: #fff7e0; border-bottom: 1px solid #f3dfa2; color: #7a5a00; text-align: center; font-size: .85rem; padding: 7px 12px; }
.demo-banner b { font-weight: 600; }`;
const backend = read('demo/demo-backend.js');
const app = read('public/app.js');

html = html
  .replace('<link rel="stylesheet" href="/styles.css" />', () => `<style>\n${css}\n</style>`)
  .replace('<body>', () => `<body>\n  <div class="demo-banner"><b>Live demo:</b> accounts and data are saved only in this browser. The full version runs on a Node.js server with a SQLite database.</div>`)
  .replace('<script src="/app.js"></script>', () => `<script>\n${backend}\n</script>\n  <script>\n${app}\n</script>`)
  .replace('<title>Progress Tracker</title>', '<title>Progress Tracker (live demo)</title>');

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'demo.html'), html);
console.log('Wrote dist/demo.html', (html.length / 1024).toFixed(1) + ' KB');
