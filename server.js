// CoverPDF: convert web page URL(s) to PDF (default A7 landscape, e.g. Viettel Post labels)
const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const puppeteer = require('puppeteer');
const { PDFDocument } = require('pdf-lib');

const PORT = process.env.PORT || 6854;
const PAPERS = { // mm, portrait w x h
  A7: [74, 105], A6: [105, 148], A5: [148, 210], A4: [210, 297],
  '100x150': [100, 150], '80x80': [80, 80],
};

let browserPromise = null;
function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
        ...(process.env.CHROME_PROXY ? ['--proxy-server=' + process.env.CHROME_PROXY] : [])],
    }).catch(e => { browserPromise = null; throw e; });
  }
  return browserPromise;
}

function isPrivateIP(ip) {
  if (ip.includes(':')) return ip === '::1' || ip.toLowerCase().startsWith('fe80') || ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd');
  const p = ip.split('.').map(Number);
  return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('URL không hợp lệ: ' + raw); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Chỉ hỗ trợ http/https');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Không cho phép địa chỉ nội bộ');
  const addrs = await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('Không phân giải được tên miền: ' + host);
  if (addrs.some(a => isPrivateIP(a.address))) throw new Error('Không cho phép địa chỉ nội bộ');
  return u.toString();
}

async function urlToPdf(url, paper, landscape) {
  const [pw, ph] = PAPERS[paper] || PAPERS.A7;
  const w = landscape ? ph : pw, h = landscape ? pw : ph;
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: Math.round(w * 96 / 25.4), height: Math.round(h * 96 / 25.4) });
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 800)); // let barcodes/QR render
    await page.emulateMediaType('print');
    return await page.pdf({
      width: w + 'mm', height: h + 'mm',
      printBackground: true, preferCSSPageSize: false,
      margin: { top: 0, bottom: 0, left: 0, right: 0 },
    });
  } finally { await page.close().catch(() => {}); }
}

async function convert(urls, paper, landscape) {
  const pdfs = [];
  for (const u of urls.slice(0, 20)) pdfs.push(await urlToPdf(await assertPublicUrl(u), paper, landscape));
  if (pdfs.length === 1) return pdfs[0];
  const out = await PDFDocument.create();
  for (const buf of pdfs) {
    const doc = await PDFDocument.load(buf);
    (await out.copyPages(doc, doc.getPageIndices())).forEach(p => out.addPage(p));
  }
  return Buffer.from(await out.save());
}

// Đếm số lượt đã cover, lưu bền trên đĩa
const COUNT_FILE = path.join(__dirname, 'data', 'count.json');
let coverCount = 0;
try { coverCount = JSON.parse(fs.readFileSync(COUNT_FILE, 'utf8')).count || 0; } catch {}
function bumpCount(n) {
  coverCount += n;
  try {
    fs.mkdirSync(path.dirname(COUNT_FILE), { recursive: true });
    fs.writeFileSync(COUNT_FILE, JSON.stringify({ count: coverCount }));
  } catch {}
  return coverCount;
}

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 20;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"status":"ok"}'); }
  if (u.pathname === '/api/stats') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ count: coverCount })); }
  if (u.pathname === '/api/convert' && req.method === 'POST') {
    if (rateLimited(req.socket.remoteAddress || '')) { res.writeHead(429); return res.end('Quá nhiều yêu cầu, chờ 1 phút'); }
    let body = '';
    req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { urls, paper = 'A7', landscape = true } = JSON.parse(body || '{}');
        const list = (Array.isArray(urls) ? urls : [urls]).map(s => String(s || '').trim()).filter(Boolean);
        if (!list.length) throw new Error('Chưa nhập URL');
        const pdf = await convert(list, paper, !!landscape);
        bumpCount(list.length);
        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-disposition': `attachment; filename="coverpdf-${paper.toLowerCase()}-${Date.now()}.pdf"`,
        });
        res.end(pdf);
      } catch (e) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Lỗi: ' + e.message);
      }
    });
    return;
  }
  const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
  const fp = path.join(__dirname, 'public', file);
  if (!fp.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('Not found'); }
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon' };
  res.writeHead(200, { 'content-type': types[path.extname(fp)] || 'application/octet-stream' });
  res.end(fs.readFileSync(fp));
});
server.listen(PORT, '127.0.0.1', () => console.log('CoverPDF listening on 127.0.0.1:' + PORT));
