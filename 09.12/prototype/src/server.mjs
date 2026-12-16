import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

import { buildPlan } from './strategy.mjs';
import { createModelGenerator } from './model.mjs';
import { createPilot } from './pilot.mjs';

import { readBody, sendJson } from './http.mjs';
import { createCampaignHandler } from './campaign-api.mjs';
import { createProgressHandler } from './progress-api.mjs';
import { createContentHandler } from './content-api.mjs';
import { createTelegramHandler } from './telegram.mjs';

const DEFAULT_PORT = 4317;

const LEGACY_FILES = new Map([
  ['/legacy', 'index.html'], ['/legacy/', 'index.html'], ['/pilot', 'pilot.html'], ['/pilot/', 'pilot.html'],
  ['/legacy/styles.css', 'styles.css'], ['/legacy/app.mjs', 'app.mjs'], ['/pilot.mjs', 'pilot.mjs'],
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.woff2': 'font/woff2', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown; charset=utf-8', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain; charset=utf-8',
};

async function serveStatic(response, pathname) {
  const legacy = LEGACY_FILES.get(pathname);
  const file = legacy ?? (pathname === '/' ? 'index.html' : pathname.slice(1));
  const contentType = MIME_TYPES[extname(file)];
  if (!contentType || !file.split('/').every(part => /^[\w-]+(?:\.[\w-]+)*$/.test(part))) {
    return sendJson(response, 404, { error: 'not-found' });
  }

  let content;
  try {
    const folder = legacy ? '../public/' : '../deploy/vercel/public/';
    content = await readFile(new URL(folder + file, import.meta.url));
    if (legacy?.endsWith('.html')) {
      content = Buffer.from(content.toString('utf8')
        .replace('href="/styles.css"', 'href="/legacy/styles.css"')
        .replace('src="/app.mjs"', 'src="/legacy/app.mjs"'));
    }
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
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

export function createServer({ generate, pilot, campaign, progress, content, telegram } = {}) {
  const handleCampaign = createCampaignHandler(campaign);
  const handleProgress = createProgressHandler(progress);
  const handleContent = createContentHandler(content);
  const handleTelegram = createTelegramHandler(telegram);
  const handlePilot = createPilot(pilot);
  const generator =
    typeof generate === 'function'
      ? generate
      : createModelGenerator({ apiKey: process.env.POLZA_API_KEY });

  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      if (pathname === '/api/telegram') {
        await handleTelegram(request, response);
        return;
      }
      if (pathname === '/api/campaign') {
        await handleCampaign(request, response);
        return;
      }
      if (pathname === '/api/progress') {
        await handleProgress(request, response);
        return;
      }
      if (pathname === '/api/content') {
        await handleContent(request, response);
        return;
      }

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

      if (request.method === 'GET' || request.method === 'HEAD') {
        await serveStatic(response, pathname);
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
