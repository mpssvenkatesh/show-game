// Local play without Firebase: `npm run dev`, then open one tab per player in the same browser.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const files = { '/': 'public/index.html', '/app.js': 'public/app.js', '/game.js': 'public/game.js', '/style.css': 'public/style.css', '/icon.svg': 'public/icon.svg', '/fbmock.js': 'tests/fbmock.js' };
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
http.createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/firebase-config.js') return res.writeHead(200, { 'content-type': types.js }).end("export const firebaseConfig = { apiKey: 'dev' };");
  if (!files[path]) return res.writeHead(404).end();
  let body = await readFile(new URL(files[path], root));
  if (path === '/app.js') body = body.toString().replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-\w+\.js/g, '/fbmock.js');
  res.writeHead(200, { 'content-type': types[files[path].split('.').pop()] }).end(body);
}).listen(5174, '127.0.0.1', () => console.log('http://localhost:5174'));
