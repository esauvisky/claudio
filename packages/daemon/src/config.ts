import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import webpush from 'web-push';

export type Config = {
  bind: string;
  port: number;
  publicUrl: string;
  tlsCert: string;
  tlsKey: string;
  idleReleaseMinutes: number;
  uploadMaxBytes: number;
};

export type VapidKeys = {
  publicKey: string;
  privateKey: string;
};

const CONFIG_KEYS: Array<keyof Config> = ['bind', 'port', 'publicUrl', 'tlsCert', 'tlsKey', 'idleReleaseMinutes', 'uploadMaxBytes'];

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

// A private CA plus a server certificate signed by it: the phone installs the CA once and then trusts the
// daemon, which the PWA and Web Push require.
function createCertificates(tlsDir: string, lan: string): void {
  const openssl = (...args: string[]): void => {
    execFileSync('openssl', args, { cwd: tlsDir, stdio: 'pipe' });
  };
  writeFileSync(
    join(tlsDir, 'server.ext'),
    `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:${lan},DNS:${hostname()},DNS:${hostname()}.local\n`,
  );
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-keyout', 'ca-key.pem', '-out', 'ca.pem', '-subj', `/CN=claudio CA (${hostname()})`);
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'server.csr', '-subj', `/CN=${hostname()}`);
  openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca-key.pem', '-CAcreateserial', '-days', '800', '-extfile', 'server.ext', '-out', 'cert.pem');
}

export function initConfig(): Config {
  const lan = lanAddress();
  const tlsDir = join(configDir(), 'tls');
  const config: Config = {
    bind: lan,
    port: 8443,
    publicUrl: `https://${lan}:8443`,
    tlsCert: join(tlsDir, 'cert.pem'),
    tlsKey: join(tlsDir, 'key.pem'),
    idleReleaseMinutes: 15,
    uploadMaxBytes: 25 * 1024 * 1024,
  };
  mkdirSync(tlsDir, { recursive: true });
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  createCertificates(tlsDir, lan);
  writeFileSync(defaultConfigPath(), JSON.stringify(config, null, 2));
  writeFileSync(tokenPath(), randomBytes(32).toString('hex'), { mode: 0o600 });
  writeFileSync(vapidPath(), JSON.stringify(webpush.generateVAPIDKeys(), null, 2), { mode: 0o600 });
  return config;
}
