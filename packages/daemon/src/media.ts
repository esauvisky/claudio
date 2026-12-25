import { basename, dirname } from 'node:path';
import type { FastifyReply } from 'fastify';

// What the web app puts in a player; its list of extensions is the same.
export const PLAYABLE_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aac: 'audio/aac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

// A player seeks with range requests, which the sender behind @fastify/static answers. `path` is absolute and already
// resolved; dot files are allowed because every file the owner can read is served.
export function sendPlayable(reply: FastifyReply, path: string, type: string): FastifyReply {
  return (
    reply
      .type(type)
      .header('content-security-policy', 'sandbox')
      // Claude may write the same file again, so the browser asks before using its copy.
      .header('cache-control', 'private, no-cache')
      .sendFile(basename(path), dirname(path), { contentType: false, cacheControl: false, dotfiles: 'allow' })
  );
}
