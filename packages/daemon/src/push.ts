import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import webpush, { type PushSubscription, WebPushError } from 'web-push';
import type { Config } from './config.js';
import { loadVapid, stateDir } from './config.js';
import type { Naming } from './naming.js';

const GONE_STATUS = [404, 410];
const LINE_CHARS = 120;

// Text for one line of a notification: markdown marks dropped, the first sentence, cut to fit.
export function oneLine(text: string): string {
  const plain = text
    .replace(/^\s*```.*$/gm, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#+|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(/^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain);
}

export function cut(text: string): string {
  return text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS - 1).trimEnd()}…`;
}

export class Push {
  private path = join(stateDir(), 'push-subscriptions.json');
  private vapid = loadVapid();
  private visibleCounts = new Map<string, number>();

  constructor(
    private config: Config,
    private naming: Naming,
  ) {
    webpush.setVapidDetails(config.publicUrl, this.vapid.publicKey, this.vapid.privateKey);
  }

  publicKey(): string {
    return this.vapid.publicKey;
  }

  add(subscription: PushSubscription): void {
    this.save([...this.subscriptions().filter((existing) => existing.endpoint !== subscription.endpoint), subscription]);
  }

  // Counts clients that have the session on screen; nobody needs a push for what they are looking at.
  setVisible(sessionId: string, visible: boolean): void {
    const count = (this.visibleCounts.get(sessionId) ?? 0) + (visible ? 1 : -1);
    if (count === 0) this.visibleCounts.delete(sessionId);
    else this.visibleCounts.set(sessionId, count);
  }

  // The title names the session: its automatic title, or its folder until it has been named.
  send(sessionId: string, cwd: string, body: string): void {
    if (this.visibleCounts.has(sessionId)) return;
    const title = this.naming.title(sessionId) ?? basename(cwd);
    const payload = JSON.stringify({ title, body, url: `${this.config.publicUrl}/s/${sessionId}` });
    for (const subscription of this.subscriptions()) {
      void webpush.sendNotification(subscription, payload).catch((error: unknown) => {
        // The push service reports a subscription the browser dropped; anything else is a real failure.
        if (error instanceof WebPushError && GONE_STATUS.includes(error.statusCode)) {
          this.save(this.subscriptions().filter((existing) => existing.endpoint !== subscription.endpoint));
          return;
        }
        console.error(`push to ${subscription.endpoint} failed:`, error);
      });
    }
  }

  private subscriptions(): PushSubscription[] {
    // the file does not exist until the first device enables notifications
    if (!existsSync(this.path)) return [];
    return JSON.parse(readFileSync(this.path, 'utf8')) as PushSubscription[];
  }

  private save(subscriptions: PushSubscription[]): void {
    writeFileSync(this.path, JSON.stringify(subscriptions, null, 2));
  }
}
