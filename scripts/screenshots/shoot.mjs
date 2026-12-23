// Takes the README pictures of the demo daemon into $DEMO/shots. Run by run.sh, inside its namespace.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const { DEMO } = process.env;
const { chromium } = createRequire(`${DEMO}/`)('playwright-core');
const ORIGIN = 'https://claudio.example.com';
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

const showView = (page, view) => page.getByRole('radio', { name: view, exact: true }).click();

// `path` names a session by its key in demo.py. `ready` is on the page once it shows what the picture is of.
const SHOTS = [
  { name: 'desktop-session', path: '/s/@ratelimit', ready: '.composer-pickers .picker' },
  { name: 'desktop-agents', path: '/s/@audit', ready: '.running-item >> nth=1' },
  { name: 'desktop-question', path: '/s/@shop', ready: '.previews', prepare: (page) => page.locator('.option').first().click() },
  {
    name: 'desktop-image',
    path: '/s/@water',
    ready: 'figure.shown img',
    prepare: (page) => page.locator('figure.shown').evaluate((figure) => figure.scrollIntoView({ block: 'center' })),
  },
  {
    name: 'desktop-settings',
    path: '/',
    ready: '.card',
    prepare: async (page) => {
      // The headless browser refuses notifications for good; a person's browser has not been asked yet.
      await page.evaluate(() => Object.defineProperty(Notification, 'permission', { value: 'default' }));
      await page.getByRole('link', { name: 'Settings' }).click();
      await page.getByLabel('Deep search model').waitFor();
    },
  },
  {
    name: 'desktop-new',
    path: '/new/home/alex/code/weather-api',
    ready: '.folder-chip',
    prepare: async (page) => {
      await showView(page, 'Folders');
      await page.locator('.folder-label', { hasText: 'pixel-garden' }).click();
      await page.locator('.folder-chip').click();
      await page.getByText('Use weather-api').waitFor();
    },
    // The daemon keeps the view for every device.
    after: (page) => page.keyboard.press('Escape').then(() => showView(page, 'Status')),
  },
  { name: 'mobile-list', path: '/', ready: '.card' },
  { name: 'mobile-session', path: '/s/@ratelimit', ready: '.reply' },
  {
    name: 'mobile-share',
    path: '/',
    ready: '.card',
    // Left the way the service worker leaves what Android hands it.
    prepare: async (page) => {
      await page.evaluate(async () => {
        const form = new FormData();
        form.append('text', 'The radar tiles are blank on the tablet, see the screenshot');
        form.append('files', new File(['demo'], 'Screenshot_20261222-171408.png', { type: 'image/png' }));
        await (await caches.open('share')).put('/share/form', new Response(form));
      });
      await page.goto(`${ORIGIN}/share`);
      await page.getByText('Add to').waitFor();
    },
  },
];

// The pairing cookie is only sent over TLS, so this stands where the reverse proxy does.
tls
  .createServer({ key: readFileSync(`${DEMO}/tls.key`), cert: readFileSync(`${DEMO}/tls.crt`) }, (socket) => {
    const upstream = net.connect(8799, '127.0.0.1');
    socket.pipe(upstream).pipe(socket);
    // The browser drops its open connections with each page.
    socket.on('error', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
  })
  .listen(8800, '127.0.0.1');

const sessions = JSON.parse(readFileSync(`${DEMO}/sessions.json`, 'utf8'));
const token = readFileSync(`${DEMO}/home/.local/state/claudio/token`, 'utf8').trim();
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP claudio.example.com 127.0.0.1:8800', '--ignore-certificate-errors'] });
const wanted = process.argv.slice(2);
const failures = [];
for (const { name, path, ready, prepare, after } of SHOTS.filter((shot) => wanted.length === 0 || wanted.includes(shot.name))) {
  const started = Date.now();
  const context = await browser.newContext({ ...DEVICES[name.split('-')[0]], colorScheme: 'dark', locale: 'en-US' });
  await context.addCookies([{ name: 'claudio_token', value: token, url: ORIGIN, httpOnly: true, secure: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(`${name}: ${error.message}`));
  await page.goto(ORIGIN + path.replace(/@(\w+)/, (_, key) => sessions[key]));
  await page.locator(ready).first().waitFor();
  if (prepare !== undefined) await prepare(page);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${DEMO}/shots/${name}.png`, animations: 'disabled' });
  if (after !== undefined) await after(page);
  await context.close();
  console.log(`${name} (${Date.now() - started} ms)`);
}
await browser.close();
if (failures.length > 0) throw new Error(failures.join('\n'));
process.exit(0);
