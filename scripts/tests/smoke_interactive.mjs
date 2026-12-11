import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const useGpuWindow = Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) && process.env.PW_HEADLESS !== '1';

const GAME_DIR =
  '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game';
const PORT = 4179;
const URL = `http://127.0.0.1:${PORT}/`;
const FORBIDDEN_INPUT_TEXT_RE = /\b(WASD|L1|R1|Spacebar|Gamepad)\b/i;

function findChromeExecutable() {
  const candidates = [
    path.join(
      process.env.HOME || '/home/emonfort',
      '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'
    ),
    path.join(
      process.env.HOME || '/home/emonfort',
      '.cache/ms-playwright/chromium-1255/chrome-linux/chrome'
    ),
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/snap/bin/chromium',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not respond at ${url}`);
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function checkNoForbiddenText(page, label) {
  const visibleText = await page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const parts = [];
    let node;
    while ((node = walk.nextNode())) {
      const el = node.parentElement;
      if (!el) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const txt = node.textContent?.trim();
      if (txt) parts.push(txt);
    }
    return parts.join(' ');
  });
  const match = visibleText.match(FORBIDDEN_INPUT_TEXT_RE);
  assert(!match, `[${label}] Texto de teclado/gamepad prohibido detectado en DOM visible: "${match?.[0]}"`);
}

async function performRealWashScrub(page) {
  const pad = page.locator('#wash-pad-area');
  await pad.waitFor({ state: 'visible', timeout: 8000 });
  const box = await pad.boundingBox();
  assert(box && box.width > 10 && box.height > 10, 'Bounding box de #wash-pad-area inválido');

  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = Math.min(box.width * 0.28, 48);
  const ry = Math.min(box.height * 0.22, 24);

  await page.mouse.move(cx, cy);
  await page.mouse.down();

  const start = Date.now();
  let angle = 0;
  let completed = false;
  while (Date.now() - start < 5000) {
    angle += 0.7;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    await page.mouse.move(x, y, { steps: 3 });
    await page.waitForTimeout(80);

    completed = await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      return Boolean(eng?.getSnapshot()?.hygiene?.washCompleted);
    });
    if (completed) break;
  }

  await page.mouse.up();
  assert(completed, 'El lavado clínico en #wash-pad-area no alcanzó 100%');
  await page.locator('#btn-wash-done').waitFor({ state: 'visible', timeout: 5000 });
}

async function runViewportSmoke(browser, spec) {
  const { name, contextOptions, isMobile } = spec;
  const consoleErrors = [];
  const networkErrors = [];

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[${name}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(`[${name}] ${err.message}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      networkErrors.push(`[${name}] ${res.status()} ${res.url()}`);
    }
  });

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_ENGINE__), {
      timeout: 25000,
    });
    await page.locator('#btn-start-game').waitFor({ state: 'visible', timeout: 10000 });
    await checkNoForbiddenText(page, `${name}:title`);

    // 1. Pulsar botón real "Comenzar Turno Matinal"
    await page.locator('#btn-start-game').click();
    await page.locator('[data-jewel="reloj"]').waitFor({ state: 'visible', timeout: 8000 });

    // 2. Clics reales en checklist NOM-251
    const checklistSelectors = [
      '[data-jewel="reloj"]',
      '[data-jewel="anillo"]',
      '[data-jewel="pulsera"]',
      '[data-ppe="cofia"]',
      '[data-ppe="cubrebocas"]',
      '#chk-uniform',
      '#chk-dirty',
      '#chk-surfaces',
      '#chk-vitrine',
      '#btn-ut-pinzas',
    ];
    for (const sel of checklistSelectors) {
      const loc = page.locator(sel);
      await loc.waitFor({ state: 'visible', timeout: 5000 });
      await loc.click();
    }

    const preWashChecks = await page.evaluate(() => {
      const snap = window.__POE_ENGINE__.getSnapshot();
      const h = snap.hygiene;
      return {
        jewelryOk: h.jewelryRemoved.reloj && h.jewelryRemoved.anillo && h.jewelryRemoved.pulsera,
        ppeOk: h.cofiaEquipped && h.cubrebocasEquipped && h.uniformeLimpioConfirmed,
        surfacesOk: h.dirtyTrayRemoved && h.cleanTrayApproved && h.cleanRackApproved,
        vitrineClosed: snap.vitrine.closedInitiallyInApertura && !snap.vitrine.isOpen,
        pinzas: h.utensilEquipped === 'pinzas',
      };
    });
    assert(
      preWashChecks.jewelryOk &&
        preWashChecks.ppeOk &&
        preWashChecks.surfacesOk &&
        preWashChecks.vitrineClosed &&
        preWashChecks.pinzas,
      `[${name}] Checklist NOM-251 incompleta tras clics reales: ${JSON.stringify(preWashChecks)}`
    );

    // 3. Abrir #btn-go-wash y frotar #wash-pad-area hasta 100%
    await page.locator('#btn-go-wash').click();
    await performRealWashScrub(page);

    // 4. Cerrar wash sheet y luego cerrar sheet de apertura
    await page.locator('#btn-wash-done').click();
    await page.locator('#sh-close').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#sh-close').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });

    // 5. Probar botones de herramientas [data-tool] y #btn-mute
    for (const tool of ['pinzas', 'sonda', 'tocar']) {
      const btn = page.locator(`[data-tool="${tool}"]`);
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.click();
      await page.waitForFunction(
        (t) => document.querySelector(`[data-tool="${t}"]`)?.classList.contains('active'),
        tool,
        { timeout: 4000 }
      );
    }

    const muteBefore = await page.locator('#btn-mute').textContent();
    await page.locator('#btn-mute').click();
    const muteAfter = await page.locator('#btn-mute').textContent();
    assert(muteBefore?.trim() !== muteAfter?.trim(), `[${name}] #btn-mute no cambió estado al pulsar`);
    await page.locator('#btn-mute').click();

    // 6. En móvil, probar los 3 botones de paneo [data-pan]
    if (isMobile) {
      for (const zone of ['cold', 'counter', 'ovens']) {
        const panBtn = page.locator(`[data-pan="${zone}"]`);
        await panBtn.waitFor({ state: 'visible', timeout: 5000 });
        await panBtn.click();
        await page.waitForFunction(
          (z) => document.querySelector(`[data-pan="${z}"]`)?.classList.contains('active'),
          zone,
          { timeout: 4000 }
        );
      }
    }

    await checkNoForbiddenText(page, `${name}:gameplay`);

    assert(consoleErrors.length === 0, `[${name}] Errores de consola: ${consoleErrors.join(' | ')}`);
    assert(networkErrors.length === 0, `[${name}] Errores de red: ${networkErrors.join(' | ')}`);

    return {
      viewport: name,
      ok: true,
      consoleErrors,
      networkErrors,
      preWashChecks,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const viteBin = path.join(GAME_DIR, 'node_modules', '.bin', 'vite');
  const serverCmd = fs.existsSync(viteBin) ? viteBin : 'npx';
  const serverArgs = fs.existsSync(viteBin)
    ? ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort']
    : ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'];

  const server = spawn(serverCmd, serverArgs, {
    cwd: GAME_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  let exitCode = 0;

  try {
    await waitForServer(URL);
    browser = await chromium.launch({
      headless: !useGpuWindow,
      executablePath: findChromeExecutable(),
      // Con pantalla: ventana real y WebGL por la GPU. Sin pantalla (o PW_HEADLESS=1):
      // headless con SwiftShader, que dibuja el 3D con la CPU y la calienta mucho.
      args: useGpuWindow
        ? ['--ignore-gpu-blocklist', '--no-sandbox']
        : [
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
            '--no-sandbox',
          ],
    });

    const results = [];
    results.push(
      await runViewportSmoke(browser, {
        name: 'mobile_390x844',
        isMobile: true,
        contextOptions: {
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
          hasTouch: true,
          isMobile: true,
        },
      })
    );
    results.push(
      await runViewportSmoke(browser, {
        name: 'desktop_1344x756',
        isMobile: false,
        contextOptions: {
          viewport: { width: 1344, height: 756 },
          deviceScaleFactor: 1,
        },
      })
    );

    console.log(JSON.stringify({ ok: true, port: PORT, results }, null, 2));
  } catch (err) {
    exitCode = 1;
    console.error(err);
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        // ignore close error
      }
    }
    try {
      server.kill('SIGKILL');
    } catch {
      // ignore kill error
    }
    process.exit(exitCode);
  }
}

main();
