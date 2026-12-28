import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import type { AnswerPayload, ListPrefs } from '@claudio/protocol';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PushSubscription } from 'web-push';
import { Catalog } from './catalog.js';
import { type Config, loadToken, stateDir } from './config.js';
import { Hooks } from './hooks.js';
import { PLAYABLE_TYPES, sendPlayable } from './media.js';
import { Naming } from './naming.js';
import { DeepSearch } from './search.js';
import { Seen } from './seen.js';
import { ListPrefsStore } from './listPrefs.js';
import { Clones } from './clones.js';
import { AgentsCache, agentTranscriptPath } from './agents.js';
import { ProtocolServer } from './protocol.js';
import { Push } from './push.js';
import { type SessionSnapshot, Sessions } from './sessions.js';
import { Takeover } from './takeover.js';
import { openHostPath, TerminalMonitor } from './terminal.js';
import { lastRowAt, turnActivity } from './transcript.js';
import { isValidAgentId, isValidRunId, readAgentMessages, readWorkflow, readWorkflowAgent } from './workflows.js';

const COOKIE = 'claudio_token';
const YEAR_SECONDS = 365 * 24 * 60 * 60;
const UPLOADS_DIR = join(homedir(), '.cache', 'claudio', 'uploads');
// The protocol types this daemon started with, hashed the same way the web build hashes the ones it was built with.
// Every response carries it, so a page from another build reloads instead of waiting on messages that never come.
const PROTOCOL_HASH = createHash('sha256')
  .update(readFileSync(join(dirname(fileURLToPath(import.meta.resolve('@claudio/protocol'))), 'index.d.ts')))
  .digest('hex')
  .slice(0, 12);
// The web build made with the same protocol (packages/web/vite.config.ts).
const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist', PROTOCOL_HASH);
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};
const MEDIA_TYPES: Record<string, string> = {
  ...IMAGE_TYPES,
  ico: 'image/x-icon',
  avif: 'image/avif',
  pdf: 'application/pdf',
};

const TEXT_SNIFF_BYTES = 8192;

function isUtf8Text(path: string): boolean {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(TEXT_SNIFF_BYTES);
    let length = readSync(fd, buffer, 0, buffer.length, 0);
    if (length === 0) return true;
    const sample = buffer.subarray(0, length);
    if (sample.includes(0)) return false;
    // Trim a multi-byte UTF-8 character cut across the sniff boundary when the file is longer than the buffer.
    if (length === buffer.length) {
      let cut = length;
      while (cut > 0 && cut > length - 4 && (sample[cut - 1]! & 0xc0) === 0x80) cut -= 1;
      if (cut > 0 && (sample[cut - 1]! & 0x80) !== 0) {
        const lead = sample[cut - 1]!;
        const needed = (lead & 0xe0) === 0xc0 ? 2 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf8) === 0xf0 ? 4 : 1;
        if (length - (cut - 1) < needed) length = cut - 1;
      }
    }
    const slice = sample.subarray(0, length);
    return Buffer.from(slice.toString('utf8'), 'utf8').equals(slice);
  } finally {
    closeSync(fd);
  }
}

async function resolveFilePath(sessionId: string, rawPath: string): Promise<string | null> {
  let target: string;
  if (rawPath.startsWith('file://')) {
    target = fileURLToPath(rawPath);
  } else if (rawPath.startsWith('/')) {
    target = rawPath;
  } else {
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
    target = resolve(info.cwd, rawPath);
  }
  if (!existsSync(target)) return null;
  return realpathSync(target);
}

export async function startServer(config: Config): Promise<() => Promise<void>> {
  const token = Buffer.from(loadToken());
  const origin = new URL(config.publicUrl).origin;
  const catalog = new Catalog();
  const naming = new Naming(catalog);
  const push = new Push(config, naming);
  const sessions = new Sessions(config, push, naming);
  // No transcript watchers while automatic naming is off.
  const watchNames = () => naming.watchNewSessions((id) => sessions.has(id));
  let stopNaming = naming.settings().namingModel === null ? null : watchNames();
  const monitor = new TerminalMonitor(catalog);
  const seen = new Seen();
  const listPrefs = new ListPrefsStore();
  const clones = new Clones();
  const agentsCache = new AgentsCache();
  const search = new DeepSearch(catalog, naming);
  const protocol = new ProtocolServer(catalog, sessions, monitor, new Takeover(catalog, sessions, monitor), push, seen, naming, listPrefs, clones, search);
  const hooks = new Hooks(push, sessions);
  const settings = () => ({ ...naming.settings(), searchModel: search.searchModel() });

  // The sessions the daemon held when it last stopped, reopened so a restart does not leave them stored.
  // The file goes only once all are back, so a failed reopen leaves the rest of the list for the next start.
  const reopenPath = join(stateDir(), 'reopen.json');
  if (existsSync(reopenPath)) {
    for (const snapshot of JSON.parse(readFileSync(reopenPath, 'utf8')) as SessionSnapshot[]) {
      // A terminal may have resumed it while the daemon was down, and two processes on one session diverge.
      if (catalog.holder(snapshot.sessionId, undefined).owner === 'terminal') continue;
      // The user may have deleted it while the daemon was down.
      if ((await getSessionInfo(snapshot.sessionId)) === undefined) {
        console.error(`not reopening ${snapshot.sessionId}: its transcript is gone`);
        continue;
      }
      await sessions.restore(snapshot);
    }
    rmSync(reopenPath);
  }

  const isToken = (candidate: string | undefined): boolean => {
    if (candidate === undefined) return false;
    const given = Buffer.from(candidate);
    return given.length === token.length && timingSafeEqual(given, token);
  };

  // Plain HTTP: the reverse proxy in front of the daemon terminates TLS and serves `publicUrl`.
  const app: FastifyInstance = Fastify();
  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, { limits: { fileSize: config.uploadMaxBytes } });
  await app.register(fastifyWebsocket);
  await app.register(fastifyStatic, { root: WEB_ROOT });
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-claudio-protocol', PROTOCOL_HASH);
  });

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

  // A transcript with no timestamped row holds nothing to read.
  const isAnswerUnread = (sessionId: string): boolean => {
    const at = lastRowAt(catalog.transcriptPath(sessionId));
    return at !== undefined && seen.isUnread(sessionId, at);
  };

  app.get('/api/sessions', async () => {
    const summaries = await catalog.list(sessions.states());
    const paths = catalog.transcriptPaths();
    const started = catalog.processesStartedAt();
    return summaries.map((summary) => {
      // Absent for a session no process holds.
      const liveSince = started.get(summary.sessionId);
      const children = agentsCache.get(summary.sessionId, paths.get(summary.sessionId)!, summary.lastModified, liveSince === undefined ? null : liveSince);
      return {
      ...summary,
      waitingFor: sessions.waitingFor(summary.sessionId),
      request: sessions.request(summary.sessionId),
      autoTitle: naming.title(summary.sessionId),
      naming: naming.awaitingTitle(summary.sessionId),
      cloneOf: clones.of(summary.sessionId),
      ...(children.agents.length > 0 && { agents: children.agents }),
      ...(children.workflows.length > 0 && { workflows: children.workflows }),
      // Only a session between turns has an answer waiting to be read. A Claude Code process left open touches
      // its transcript about hourly without writing to it, so a newer mtime only makes the last row worth reading.
      unread:
        (summary.state === 'idle' || summary.state === 'background' || summary.state === 'stored') &&
        seen.isUnread(summary.sessionId, summary.lastModified) &&
        isAnswerUnread(summary.sessionId),
      ...(summary.state === 'running' || summary.state === 'waiting'
        ? turnActivity(catalog.transcriptPath(summary.sessionId))
        : {}),
      };
    });
  });

  app.post(
    '/api/sessions/:sessionId/answer',
    (request: FastifyRequest<{ Params: { sessionId: string }; Body: { requestId: string; result: AnswerPayload } }>) => {
      sessions.answer(request.params.sessionId, request.body.requestId, request.body.result);
      return {};
    },
  );

  // The owner is done with a session's new reply without opening it.
  app.post('/api/sessions/:sessionId/read', (request: FastifyRequest<{ Params: { sessionId: string } }>) => {
    seen.markRead(request.params.sessionId);
    return {};
  });

  app.get('/api/sessions/:sessionId/messages', (request: FastifyRequest<{ Params: { sessionId: string } }>) =>
    catalog.history(request.params.sessionId),
  );

  app.get('/api/sessions/:sessionId/agents/:agentId', (request: FastifyRequest<{ Params: { sessionId: string; agentId: string } }>) => {
    const { sessionId, agentId } = request.params;
    return { agentId, messages: readAgentMessages(agentTranscriptPath(catalog.transcriptPath(sessionId), agentId, null)) };
  });

  app.get(
    '/api/sessions/:sessionId/workflows/:runId',
    (request: FastifyRequest<{ Params: { sessionId: string; runId: string } }>, reply) => {
      const { sessionId, runId } = request.params;
      if (!isValidRunId(runId)) return reply.code(400).send({ error: `invalid workflow run id: ${runId}` });
      const sessionDir = catalog.transcriptPath(sessionId).slice(0, -'.jsonl'.length);
      const data = readWorkflow(sessionDir, runId);
      if (data === null) return reply.code(404).send({ error: `workflow not found: ${runId}` });
      return data;
    },
  );

  app.get(
    '/api/sessions/:sessionId/workflows/:runId/agents/:agentId',
    (request: FastifyRequest<{ Params: { sessionId: string; runId: string; agentId: string } }>, reply) => {
      const { sessionId, runId, agentId } = request.params;
      if (!isValidRunId(runId)) return reply.code(400).send({ error: `invalid workflow run id: ${runId}` });
      if (!isValidAgentId(agentId)) return reply.code(400).send({ error: `invalid workflow agent id: ${agentId}` });
      const sessionDir = catalog.transcriptPath(sessionId).slice(0, -'.jsonl'.length);
      const data = readWorkflowAgent(sessionDir, runId, agentId);
      if (data === null) return reply.code(404).send({ error: `workflow agent not found: ${agentId}` });
      return data;
    },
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
    const dir = join(UPLOADS_DIR, request.query.sessionId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${randomUUID()}-${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}`);
    await pipeline(file.file, createWriteStream(path));
    if (file.file.truncated) return reply.code(413).send({ error: 'file is larger than the upload limit' });
    return { path, name: file.filename, mediaType: file.mimetype };
  });

  // The images the owner attached, for the composer's thumbnails and the echo of a sent message.
  app.get('/api/uploads', async (request: FastifyRequest<{ Querystring: { path: string } }>, reply) => {
    const real = realpathSync(request.query.path);
    if (!real.startsWith(`${realpathSync(UPLOADS_DIR)}/`)) return reply.code(403).send({ error: `${real} is not an upload` });
    const extension = extname(real).slice(1).toLowerCase();
    const type = IMAGE_TYPES[extension];
    if (type === undefined) return reply.code(415).send({ error: `not an image file type: "${extension}"` });
    return reply.type(type).header('content-security-policy', 'sandbox').send(createReadStream(real));
  });

  // Files and images Claude links in its replies, served from any readable host path.
  app.get('/api/files', async (request: FastifyRequest<{ Querystring: { session: string; path: string } }>, reply) => {
    const real = await resolveFilePath(request.query.session, request.query.path);
    if (real === null) return reply.code(404).send({ error: `file not found: ${request.query.path}` });
    if (statSync(real).isDirectory()) {
      const listing = readdirSync(real, { withFileTypes: true })
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .sort()
        .join('\n');
      return reply.type('text/plain; charset=utf-8').header('content-security-policy', 'sandbox').send(listing);
    }
    const extension = extname(real).slice(1).toLowerCase();
    const playable = PLAYABLE_TYPES[extension];
    if (playable !== undefined) return sendPlayable(reply, real, playable);
    const media = MEDIA_TYPES[extension];
    if (media !== undefined) {
      // An SVG opened on its own must not run script with this origin's cookie.
      return reply.type(media).header('content-security-policy', 'sandbox').send(createReadStream(real));
    }
    if (isUtf8Text(real)) {
      return reply.type('text/plain; charset=utf-8').header('content-security-policy', 'sandbox').send(createReadStream(real));
    }
    const name = basename(real);
    const ascii = name.replace(/["\\\r\n]/g, '_');
    return reply
      .type('application/octet-stream')
      .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('content-security-policy', 'sandbox')
      .send(createReadStream(real));
  });

  // Opens a linked file or folder in the desktop's default application via xdg-open.
  app.post('/api/open-file', async (request: FastifyRequest<{ Body: { sessionId: string; path: string } }>, reply) => {
    const real = await resolveFilePath(request.body.sessionId, request.body.path);
    if (real === null) return reply.code(404).send({ error: `file not found: ${request.body.path}` });
    await openHostPath(real);
    return {};
  });

  app.get('/api/settings', settings);

  app.post('/api/settings', async (request: FastifyRequest<{ Body: { namingModel: string | null } }>) => {
    const model = request.body.namingModel;
    if (model !== null && !(await search.models()).some((listed) => listed.value === model)) throw new Error(`unknown naming model: ${model}`);
    naming.setModel(model);
    if (model === null) {
      stopNaming?.();
      stopNaming = null;
    } else if (stopNaming === null) {
      stopNaming = watchNames();
    }
    return settings();
  });

  app.post('/api/settings/search', async (request: FastifyRequest<{ Body: { model: string | null } }>) => {
    await search.setModel(request.body.model);
    return settings();
  });

  app.post('/api/list-prefs', (request: FastifyRequest<{ Body: Partial<ListPrefs> }>) => listPrefs.update(request.body));

  app.get('/api/models', () => search.models());

  app.post('/api/search', async (request: FastifyRequest<{ Body: { description: string } }>) => ({
    sessionIds: await search.search(request.body.description),
  }));

  // The page drops a request once the query changes.
  app.get('/api/search/messages', (request: FastifyRequest<{ Querystring: { q: string } }>, reply) => {
    const superseded = new AbortController();
    reply.raw.on('close', () => superseded.abort());
    return search.messages.search(request.query.q, superseded.signal);
  });

  app.get('/api/push/key', () => ({ publicKey: push.publicKey() }));

  app.post('/api/push/subscriptions', (request: FastifyRequest<{ Body: PushSubscription }>) => {
    push.add(request.body);
    return {};
  });

  app.get('/ws', { websocket: true }, (socket) => protocol.accept(socket));

  // Client-side routes of the web app.
  app.get('/pair', (_request, reply) => reply.sendFile('index.html'));
  app.get('/new', (_request, reply) => reply.sendFile('index.html'));
  app.get('/new/*', (_request, reply) => reply.sendFile('index.html'));
  app.get('/settings', (_request, reply) => reply.sendFile('index.html'));
  app.get('/share', (_request, reply) => reply.sendFile('index.html'));
  app.get('/s/:sessionId', (_request, reply) => reply.sendFile('index.html'));
  app.get('/s/:sessionId/*', (_request, reply) => reply.sendFile('index.html'));

  await app.listen({ host: config.bind, port: config.port });
  return async () => {
    writeFileSync(reopenPath, JSON.stringify(sessions.snapshot()));
    stopNaming?.();
    hooks.stop();
    await app.close();
  };
}
