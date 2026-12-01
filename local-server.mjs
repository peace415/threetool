import { spawn } from 'node:child_process';
import { createReadStream, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const basePort = Number(process.env.PORT) || 4173;
const maxPort = basePort + 10;
const shouldOpen = process.argv.includes('--open');
const serviceName = 'threetool-editor';
const EXIT_REUSED = 2;
const lockPath = resolve(tmpdir(), serviceName + '.json');
const mimeTypes = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.exr': 'application/octet-stream',
  '.fbx': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
};

function openBrowser(url) {
  const reportFailure = (stage, detail) => {
    console.warn(`[${stage}] 自动打开浏览器失败: ${detail}`);
    console.warn(`请手动访问: ${url}`);
  };

  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', 'start', '', url], {
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', (error) => reportFailure('cmd start', error.message));
    child.on('exit', (code) => {
      if (code !== 0) {
        console.warn(`cmd start 退出码 ${code}，改用 explorer 打开...`);
        const fallback = spawn('explorer.exe', [url], { stdio: 'ignore' });
        fallback.on('error', (error) => reportFailure('explorer', error.message));
      }
    });
    return;
  }

  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { stdio: 'ignore' });
  child.on('error', (error) => reportFailure(command, error.message));
  child.unref();
}

function handleRequest(request, response) {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);

    if (pathname === '/__threetool/health') {
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
      }).end(JSON.stringify({ app: serviceName, root }));
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
    const filePath = resolve(root, relativePath);
    const pathFromRoot = relative(root, filePath);

    if (pathFromRoot.startsWith(`..${sep}`) || pathFromRoot === '..') {
      response.writeHead(403).end('Forbidden');
      return;
    }

    const stats = statSync(filePath);
    if (!stats.isFile()) throw new Error('Not a file');

    response.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Length': stats.size,
      'Content-Type': mimeTypes[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });

    if (request.method === 'HEAD') {
      response.end();
      return;
    }

    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
    stream.pipe(response);
  } catch {
    if (!response.headersSent) response.writeHead(404);
    response.end('Not found');
  }
}

function readLock() {
  try {
    return JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    return null;
  }
}

function writeLock(port) {
  try {
    writeFileSync(lockPath, JSON.stringify({ root, port, pid: process.pid }, null, 2));
  } catch (error) {
    console.warn('无法写入启动锁文件，服务仍会继续运行: ' + error.message);
  }

  const clear = () => {
    try {
      const info = readLock();
      if (info?.pid === process.pid) unlinkSync(lockPath);
    } catch {}
  };
  process.once('exit', clear);
  process.once('SIGINT', () => process.exit(0));
  process.once('SIGTERM', () => process.exit(0));
}

async function fetchWithTimeout(url, options = {}, timeout = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function isExistingEditor(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const origin = `http://127.0.0.1:${port}`;

  try {
    const health = await fetchWithTimeout(`${origin}/__threetool/health`);
    if (health.ok) {
      const info = await health.json();
      return info?.app === serviceName && resolve(info.root) === resolve(root);
    }
  } catch {}

  // Older launchers do not expose /health. Recognize their editor page too,
  // otherwise updating the launcher would leave a second server on 4174.
  try {
    const page = await fetchWithTimeout(`${origin}/`, {
      headers: { Accept: 'text/html' },
    });
    if (!page.ok) return false;
    if (!(page.headers.get('content-type') || '').toLowerCase().includes('text/html')) return false;
    const html = await page.text();
    return html.includes('<title>ThreeTool') && html.includes('css/app.css');
  } catch {
    return false;
  }
}

function reuseExistingService(port) {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`编辑器服务已经在运行: ${url}`);
  console.log('本次直接复用现有服务，不会重复启动。');
  console.log('浏览器已打开；启动窗口可以关闭，原服务会继续运行。');
  if (shouldOpen) openBrowser(url);
  process.exitCode = EXIT_REUSED;
}

function listenOnce(port) {
  return new Promise((resolveListen, rejectListen) => {
    const candidate = createServer(handleRequest);
    candidate.once('error', rejectListen);
    candidate.listen(port, '127.0.0.1', () => {
      candidate.off('error', rejectListen);
      resolveListen(candidate);
    });
  });
}

async function start() {
  const lock = readLock();
  if (lock?.port && await isExistingEditor(Number(lock.port))) {
    reuseExistingService(Number(lock.port));
    return;
  }

  let server = null;
  let port = basePort;
  while (port <= maxPort) {
    try {
      server = await listenOnce(port);
      break;
    } catch (error) {
      if (error.code === 'EADDRINUSE') {
        if (await isExistingEditor(port)) {
          reuseExistingService(port);
          return;
        }
        port += 1;
        continue;
      }
      throw error;
    }
  }

  if (!server) throw new Error(`端口 ${basePort}-${maxPort} 均被占用`);

  writeLock(port);
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Three.js 本地服务已启动: ${url}`);
  console.log('保持此窗口开启；按 Ctrl+C 可停止服务。');
  if (shouldOpen) openBrowser(url);
}

start().catch((error) => {
  console.error('编辑服务启动失败: ' + error.message);
  console.error('请关闭占用端口的程序，或重新双击启动脚本。');
  process.exitCode = 1;
});
