import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import webpush, { type PushSubscription, WebPushError } from 'web-push';
import type { Config } from './config.js';
import { loadVapid, stateDir } from './config.js';

const GONE_STATUS = [404, 410];

export class Push {
  private path = join(stateDir(), 'push-subscriptions.json');
  private vapid = loadVapid();
  private visibleCounts = new Map<string, number>();

  constructor(private config: Config) {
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

  send(sessionId: string, title: string, body: string): void {
    if (this.visibleCounts.has(sessionId)) return;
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
