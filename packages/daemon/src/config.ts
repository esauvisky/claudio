import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import webpush from 'web-push';

export type Config = {
  bind: string;
  port: number;
  publicUrl: string;
  idleReleaseMinutes: number;
  uploadMaxBytes: number;
};

export type VapidKeys = {
  publicKey: string;
  privateKey: string;
};

const CONFIG_KEYS: Array<keyof Config> = ['bind', 'port', 'publicUrl', 'idleReleaseMinutes', 'uploadMaxBytes'];

function configDir(): string {
  return join(homedir(), '.config', 'claudio');
}

export function defaultConfigPath(): string {
  return join(configDir(), 'config.json');
}

export function stateDir(): string {
  return join(homedir(), '.local', 'state', 'claudio');
}

function tokenPath(): string {
  return join(stateDir(), 'token');
}

function vapidPath(): string {
  return join(stateDir(), 'vapid.json');
}

export function loadConfig(path = defaultConfigPath()): Config {
  const config = JSON.parse(readFileSync(path, 'utf8')) as Config;
  for (const key of CONFIG_KEYS) {
    if (config[key] === undefined) throw new Error(`config ${path} is missing "${key}"`);
  }
  if (config.bind === '0.0.0.0') throw new Error('config "bind" must be a LAN address, not 0.0.0.0');
  return config;
}

export function loadToken(): string {
  return readFileSync(tokenPath(), 'utf8').trim();
}

export function loadVapid(): VapidKeys {
  return JSON.parse(readFileSync(vapidPath(), 'utf8')) as VapidKeys;
}

function lanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    const lan = addresses!.find((address) => address.family === 'IPv4' && !address.internal);
    if (lan !== undefined) return lan.address;
  }
  throw new Error('no LAN IPv4 address found');
}

export function initConfig(publicUrl: string): Config {
  const config: Config = {
    bind: lanAddress(),
    port: 8787,
    publicUrl: new URL(publicUrl).origin,
    idleReleaseMinutes: 15,
    uploadMaxBytes: 25 * 1024 * 1024,
  };
  mkdirSync(configDir(), { recursive: true });
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  writeFileSync(defaultConfigPath(), JSON.stringify(config, null, 2));
  writeFileSync(tokenPath(), randomBytes(32).toString('hex'), { mode: 0o600 });
  writeFileSync(vapidPath(), JSON.stringify(webpush.generateVAPIDKeys(), null, 2), { mode: 0o600 });
  return config;
}
