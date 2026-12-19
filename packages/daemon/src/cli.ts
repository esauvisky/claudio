#!/usr/bin/env node
import qrcode from 'qrcode-terminal';
import { defaultConfigPath, initConfig, loadConfig, loadToken } from './config.js';
import { forwardHook } from './hooks.js';
import { startServer } from './server.js';

const USAGE = `usage: claudio <command>

  init <public-url>   write the config, pairing token and push keys; the URL is the one the reverse proxy serves
  daemon              run the server
  pair                print the pairing link and QR code for a new device
  hook                forward a Claude Code hook event from stdin to the daemon`;

function pair(): void {
  const url = `${loadConfig().publicUrl}/pair#${loadToken()}`;
  console.log(url);
  qrcode.generate(url, { small: true });
}

async function daemon(): Promise<void> {
  const config = loadConfig();
  const stop = await startServer(config);
  console.log(`claudio listening on http://${config.bind}:${config.port}, served as ${config.publicUrl}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => void stop().then(() => process.exit(0)));
  }
}

const command = process.argv[2];
switch (command) {
  case 'init': {
    const config = initConfig(process.argv[3]!);
    console.log(`config written to ${defaultConfigPath()}`);
    console.log(`point the reverse proxy for ${config.publicUrl} at http://${config.bind}:${config.port}, with WebSocket upgrade`);
    break;
  }
  case 'daemon':
    await daemon();
    break;
  case 'pair':
    pair();
    break;
  case 'hook':
    forwardHook();
    break;
  default:
    console.error(USAGE);
    process.exitCode = 1;
}
