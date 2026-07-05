const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

loadEnv(path.resolve(__dirname, '..', '.env'));

const port = Number(process.env.PORT || 4000);
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.join(projectRoot, 'public');

function resolveProjectPath(value, fallback) {
  const target = value || fallback;
  return path.isAbsolute(target) ? target : path.join(projectRoot, target);
}

const dbFile = resolveProjectPath(process.env.DB_FILE, './data/xavier-card.sqlite');
const uploadDir = resolveProjectPath(process.env.UPLOAD_DIR, './public/uploads');

fs.mkdirSync(path.dirname(dbFile), { recursive: true });
fs.mkdirSync(uploadDir, { recursive: true });

const db = new DatabaseSync(dbFile);
db.exec(`
  CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    photo_path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const insertCard = db.prepare(`
  INSERT INTO cards (name, phone, photo_path)
  VALUES (?, ?, ?)
`);
const listCards = db.prepare(`
  SELECT id, name, phone, photo_path AS photoPath, created_at AS createdAt
  FROM cards
  ORDER BY id DESC
`);

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { ok: true, environment: process.env.NODE_ENV || 'development' });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/cards') {
      sendJson(response, 200, listCards.all());
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/cards') {
      const card = await handleCardSubmission(request);
      sendJson(response, 201, card);
      return;
    }

    if (request.method === 'GET') {
      serveStatic(url.pathname, response);
      return;
    }

    sendJson(response, 405, { error: 'Method not allowed.' });
  } catch (error) {
    sendJson(response, error.statusCode || 400, { error: error.message || 'Something went wrong.' });
  }
});

server.listen(port, () => {
  console.log(`XAVIER CARD running at http://localhost:${port}`);
});

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;

  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    value = value.replace(/^["']|["']$/g, '');
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(payload));
}

function serveStatic(urlPath, response) {
  const requestedPath = urlPath === '/' ? '/index.html' : decodeURIComponent(urlPath);
  const filePath = path.normalize(path.join(publicDir, requestedPath));

  if (!filePath.startsWith(publicDir)) {
    sendJson(response, 403, { error: 'Forbidden.' });
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(response, 404, { error: 'Not found.' });
      return;
    }

    response.writeHead(200, {
      'Content-Type': getContentType(filePath),
      'Cache-Control': filePath.includes(`${path.sep}uploads${path.sep}`) ? 'public, max-age=31536000' : 'no-cache'
    });
    response.end(content);
  });
}

function getContentType(filePath) {
  const types = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };
  return types[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

async function handleCardSubmission(request) {
  const contentType = request.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);

  if (!boundaryMatch) {
    throw httpError(400, 'The form must be sent as multipart data.');
  }

  const body = await readRequestBody(request, 7 * 1024 * 1024);
  const fields = parseMultipart(body, boundaryMatch[1] || boundaryMatch[2]);
  const name = String(fields.name?.value || '').trim();
  const phone = String(fields.phone?.value || '').trim();
  const photo = fields.photo;

  if (!name || !phone || !photo?.content?.length) {
    throw httpError(400, 'Name, phone number, and photo are required.');
  }

  if (!photo.contentType?.startsWith('image/')) {
    throw httpError(400, 'Only image uploads are allowed.');
  }

  const extension = getImageExtension(photo.filename, photo.contentType);
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${extension}`;
  fs.writeFileSync(path.join(uploadDir, filename), photo.content);

  const photoPath = `/uploads/${filename}`;
  const result = insertCard.run(name, phone, photoPath);

  return {
    id: Number(result.lastInsertRowid),
    name,
    phone,
    photoPath
  };
}

function readRequestBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(httpError(413, 'Upload is too large. Use an image up to 5MB.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function parseMultipart(buffer, boundary) {
  const fields = {};
  const delimiter = Buffer.from(`--${boundary}`);
  let cursor = buffer.indexOf(delimiter);

  while (cursor !== -1) {
    cursor += delimiter.length;
    if (buffer.slice(cursor, cursor + 2).toString() === '--') break;
    if (buffer.slice(cursor, cursor + 2).toString() === '\r\n') cursor += 2;

    const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), cursor);
    if (headerEnd === -1) break;

    const headers = buffer.slice(cursor, headerEnd).toString('utf8');
    const nextBoundary = buffer.indexOf(delimiter, headerEnd + 4);
    if (nextBoundary === -1) break;

    let content = buffer.slice(headerEnd + 4, nextBoundary);
    if (content.slice(-2).toString() === '\r\n') {
      content = content.slice(0, -2);
    }

    const disposition = headers.match(/content-disposition:[^\r\n]+/i)?.[0] || '';
    const name = disposition.match(/name="([^"]+)"/)?.[1];
    const filename = disposition.match(/filename="([^"]*)"/)?.[1];
    const contentType = headers.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim();

    if (name) {
      fields[name] = filename
        ? { filename, contentType, content }
        : { value: content.toString('utf8') };
    }

    cursor = nextBoundary;
  }

  return fields;
}

function getImageExtension(filename = '', contentType = '') {
  const byName = path.extname(filename).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(byName)) return byName;

  const byType = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
  };
  return byType[contentType.toLowerCase()] || '.jpg';
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
