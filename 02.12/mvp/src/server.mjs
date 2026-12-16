import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { buildPlan } from './strategy.mjs';
import { createModelGenerator } from './model.mjs';
import { createPilot } from './pilot.mjs';

const BODY_LIMIT = 16 * 1024;
const DEFAULT_PORT = 4317;

const STATIC_ROUTES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/pilot', ['pilot.html', 'text/html; charset=utf-8']],
  ['/pilot/', ['pilot.html', 'text/html; charset=utf-8']],
  ['/pilot.mjs', ['pilot.mjs', 'text/javascript; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);

  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  response.end(body);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    request.on('data', (chunk) => {
      if (settled) return;

      size += chunk.length;

      if (size > BODY_LIMIT) {
        settled = true;
        const error = new Error('Слишком большой запрос');
        error.code = 'too-large';
        reject(error);
        request.resume();
        return;
      }

      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function serveStatic(response, route) {
  const [file, contentType] = route;

  let content;
  try {
    content = await readFile(new URL(`../public/${file}`, import.meta.url));
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      sendJson(response, 404, { error: 'not-found' });
      return;
    }
    throw error;
  }

  response.writeHead(200, {
    'content-type': contentType,
    'content-length': content.length,
    'cache-control': 'no-store',
  });
  response.end(content);
}

export function createServer({ generate, pilot } = {}) {
  const handlePilot = createPilot(pilot);
  const generator =
    typeof generate === 'function'
      ? generate
      : createModelGenerator({ apiKey: process.env.POLZA_API_KEY });

  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      const pilotStep = /^\/api\/pilot\/(start|plan|decision)$/.exec(pathname)?.[1];
      if (pathname === '/api/plan' || pilotStep) {
        if (request.method !== 'POST') {
          response.writeHead(405, { allow: 'POST' });
          response.end();
          return;
        }

        let text;
        try {
          text = await readBody(request);
        } catch (error) {
          if (error && error.code === 'too-large') {
            sendJson(response, 413, { error: 'Слишком большой запрос.' });
          } else {
            sendJson(response, 400, { error: 'Не удалось прочитать запрос.' });
          }
          return;
        }

        let raw;
        try {
          raw = JSON.parse(text.replace(/^\uFEFF/, ''));
        } catch {
          sendJson(response, 400, { error: 'Некорректный JSON.' });
          return;
        }

        if (pilotStep) {
          const result = await handlePilot(pilotStep, raw);
          sendJson(response, result.status, result.body);
          return;
        }


        const plan = await buildPlan(raw, { generate: generator });

        if (plan.errors) {
          sendJson(response, 422, { errors: plan.errors });
          return;
        }

        sendJson(response, 200, plan);
        return;
      }

      if (request.method === 'GET' && STATIC_ROUTES.has(pathname)) {
        await serveStatic(response, STATIC_ROUTES.get(pathname));
        return;
      }

      sendJson(response, 404, { error: 'not-found' });
    } catch {
      if (!response.headersSent) {
        sendJson(response, 500, { error: 'Внутренняя ошибка.' });
      } else {
        response.end();
      }
    }
  });
}

function parsePort(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const port = Number(value.trim());
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = parsePort(process.env.PORT) ?? DEFAULT_PORT;
  const server = createServer();

  server.listen(port, '127.0.0.1', () => {
    console.log(`Прототип доступен: http://127.0.0.1:${port}/`);
    console.log(
      process.env.POLZA_API_KEY
        ? 'Настроен запрос к DeepSeek через Polza. При сбое используется локальная сборка.'
        : 'Локальная сборка планов по брифу.',
    );
  });
}
