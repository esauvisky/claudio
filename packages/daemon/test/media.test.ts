import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { PLAYABLE_TYPES, sendPlayable } from '../src/media.js';

const serve = async (name: string, content: string, range?: string, method: 'GET' | 'HEAD' = 'GET') => {
  const dir = mkdtempSync(join(tmpdir(), 'claudio-media-'));
  const path = join(dir, name);
  writeFileSync(path, content);
  const app = Fastify();
  await app.register(fastifyStatic, { root: dir, serve: false });
  app.get('/file', async (_request, reply) => sendPlayable(reply, path, PLAYABLE_TYPES.mp3!));
  const response = await app.inject({ method, url: '/file', headers: range === undefined ? {} : { range } });
  await app.close();
  return response;
};

describe('sendPlayable', () => {
  it('sends the whole file and says it takes ranges', async () => {
    const response = await serve('song.mp3', '0123456789');
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('0123456789');
    expect(response.headers).toMatchObject({ 'content-type': 'audio/mpeg', 'content-length': '10', 'accept-ranges': 'bytes', 'content-security-policy': 'sandbox' });
  });

  it.each([
    ['bytes=2-5', '2345', 'bytes 2-5/10'],
    ['bytes=7-', '789', 'bytes 7-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10'],
    ['bytes=0-0', '0', 'bytes 0-0/10'],
  ])('sends the part %s asks for', async (range, body, contentRange) => {
    const response = await serve('song.mp3', '0123456789', range);
    expect(response.statusCode).toBe(206);
    expect(response.body).toBe(body);
    expect(response.headers).toMatchObject({ 'content-type': 'audio/mpeg', 'content-length': String(body.length), 'content-range': contentRange });
  });

  it.each(['bytes=10-', 'bytes=20-30', 'bytes=5-2', 'bytes=-0', 'bytes=abc', 'bytes='])('refuses %s', async (range) => {
    const response = await serve('song.mp3', '0123456789', range);
    expect(response.statusCode).toBe(416);
    expect(response.headers['content-range']).toBe('bytes */10');
    expect(response.body).not.toContain('0123456789');
  });

  it.each(['items=0-1', 'bytes=0-1,4-5'])('sends the whole file for %s', async (range) => {
    const response = await serve('song.mp3', '0123456789', range);
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('0123456789');
  });

  it('serves a hidden file and a name with characters a URL reads', async () => {
    expect((await serve('.take.mp3', 'abc')).body).toBe('abc');
    expect((await serve('take #2 100%?.mp3', 'abc', 'bytes=1-')).body).toBe('bc');
  });

  it('answers HEAD without the bytes', async () => {
    const response = await serve('song.mp3', '0123456789', undefined, 'HEAD');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-length']).toBe('10');
    expect(response.body).toBe('');
  });
});
