import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PushSubscription } from 'web-push';
import { Catalog } from './catalog.js';
import { type Config, loadToken } from './config.js';
import { Hooks } from './hooks.js';
import { ProtocolServer } from './protocol.js';
import { Push } from './push.js';
import { Sessions } from './sessions.js';
import { Takeover } from './takeover.js';
import { TerminalMonitor } from './terminal.js';

const COOKIE = 'claudio_token';
const YEAR_SECONDS = 365 * 24 * 60 * 60;
const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');

export async function startServer(config: Config): Promise<() => Promise<void>> {
  const token = Buffer.from(loadToken());
  const origin = new URL(config.publicUrl).origin;
  const catalog = new Catalog();
  const push = new Push(config);
  const sessions = new Sessions(config, push);
  const monitor = new TerminalMonitor(catalog);
  const protocol = new ProtocolServer(catalog, sessions, monitor, new Takeover(catalog, sessions, monitor), push);
  const hooks = new Hooks(push, sessions);

  const isToken = (candidate: string | undefined): boolean => {
    if (candidate === undefined) return false;
    const given = Buffer.from(candidate);
    return given.length === token.length && timingSafeEqual(given, token);
  };

  const app: FastifyInstance = Fastify({
    https: { key: readFileSync(config.tlsKey), cert: readFileSync(config.tlsCert) },
  });
  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, { limits: { fileSize: config.uploadMaxBytes } });
  await app.register(fastifyWebsocket);
  await app.register(fastifyStatic, { root: WEB_ROOT });

  // The token cookie is the only credential, so every API route and the socket check it; the origin check
  // keeps another site opened in the same browser from using that cookie.
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0]!;
    if (path !== '/ws' && !path.startsWith('/api/')) return;
    if (path === '/api/pair') return;
    if (!isToken(request.cookies[COOKIE])) return reply.code(401).send({ error: 'not paired' });
    if (request.method !== 'GET' || path === '/ws') {
      if (request.headers.origin !== origin) return reply.code(403).send({ error: 'origin not allowed' });
    }
  });

  app.post('/api/pair', async (request: FastifyRequest<{ Body: { token: string } }>, reply) => {
    if (!isToken(request.body.token)) return reply.code(401).send({ error: 'invalid token' });
    reply.setCookie(COOKIE, request.body.token, {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: YEAR_SECONDS,
    });
    return {};
  });

  app.get('/api/sessions', () => catalog.list(sessions.states()));

  app.get('/api/sessions/:sessionId/messages', (request: FastifyRequest<{ Params: { sessionId: string } }>) =>
    catalog.history(request.params.sessionId),
  );

  app.get('/api/dirs', (request: FastifyRequest<{ Querystring: { parent: string } }>) =>
    readdirSync(request.query.parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => join(request.query.parent, entry.name))
      .sort(),
  );

  app.post('/api/uploads', async (request: FastifyRequest<{ Querystring: { sessionId: string } }>, reply) => {
    const file = await request.file();
    if (file === undefined) return reply.code(400).send({ error: 'no file in upload' });
    const dir = join(homedir(), '.cache', 'claudio', 'uploads', request.query.sessionId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${randomUUID()}-${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}`);
    await pipeline(file.file, createWriteStream(path));
    if (file.file.truncated) return reply.code(413).send({ error: 'file is larger than the upload limit' });
    return { path, name: file.filename, mediaType: file.mimetype };
  });

  app.get('/api/push/key', () => ({ publicKey: push.publicKey() }));

  app.post('/api/push/subscriptions', (request: FastifyRequest<{ Body: PushSubscription }>) => {
    push.add(request.body);
    return {};
  });

  app.get('/ws', { websocket: true }, (socket) => protocol.accept(socket));

  // The CA is public material; a device fetches it once, before it trusts this server.
  app.get('/ca.pem', (_request, reply) =>
    reply.type('application/x-x509-ca-cert').send(readFileSync(join(dirname(config.tlsCert), 'ca.pem'))),
  );

  // Client-side routes of the web app.
  app.get('/pair', (_request, reply) => reply.sendFile('index.html'));
  app.get('/s/:sessionId', (_request, reply) => reply.sendFile('index.html'));

  await app.listen({ host: config.bind, port: config.port });
  return async () => {
    hooks.stop();
    await app.close();
  };
}
