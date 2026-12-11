import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const useGpuWindow = Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) && process.env.PW_HEADLESS !== '1';

const GAME_DIR = '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game';
const ITER = process.argv[2] || '1';
const OUT_DIR = path.join(GAME_DIR, 'dream-loop', `iter-${ITER}`);
fs.mkdirSync(OUT_DIR, { recursive: true });

function findChromeExecutable() {
  const candidates = [
    path.join(process.env.HOME || '/home/emonfort', '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(process.env.HOME || '/home/emonfort', '.cache/ms-playwright/chromium-1255/chrome-linux/chrome'),
    '/usr/bin/chromium-browser',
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

async function run() {
  const port = 4178;
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: GAME_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const consoleErrors = [];
  const networkErrors = [];
  const execPath = findChromeExecutable();

  let browser;
  try {
    await waitForServer(url);
    browser = await chromium.launch({
      headless: !useGpuWindow,
      executablePath: execPath,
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

    // ==================== 1. CAPTURE 16:9 (1344x756) ====================
    const ctx16 = await browser.newContext({ viewport: { width: 1344, height: 756 }, deviceScaleFactor: 1 });
    const page = await ctx16.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 400) {
        networkErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
    await page.waitForTimeout(1600);

    // Captura pantalla de título 16:9
    await page.screenshot({ path: path.join(OUT_DIR, '01_16x9_title.png') });

    // Captura encuadre limpio maestro (comparación 1:1 contra concepto-1.png: 3 croissants en charola + 1 vapor en rejilla + HUD esquinas)
    await page.evaluate(() => {
      const overlay = document.querySelector('.title-overlay');
      if (overlay) overlay.style.display = 'none';
      const bottom = document.querySelector('.hud-bottom');
      if (bottom) bottom.style.display = 'none';
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT_DIR, '02_16x9_showcase_vs_ref.png') });
    const metricsShowcase = await page.evaluate(() => window.__GAME_METRICS__);

    // Restaurar y correr prueba funcional interactiva (Fase 0 -> Comandas -> Eventos -> Fase 2 -> Resumen)
    await page.evaluate(() => {
      const overlay = document.querySelector('.title-overlay');
      if (overlay) overlay.style.display = '';
      const bottom = document.querySelector('.hud-bottom');
      if (bottom) bottom.style.display = '';
    });

    await page.click('#btn-start-game');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '03_16x9_fase0_nom251.png') });

    // Completar Fase 0 limpiamente (100% óptimo para demostrar 3 estrellas 1000 pts en resumen; bloqueos negativos probados aparte en poeEngine.test.ts)
    const phase1Check = await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.removeJewelry('reloj');
      eng.removeJewelry('anillo');
      eng.removeJewelry('pulsera');
      eng.equipPPE('cofia');
      eng.equipPPE('cubrebocas');
      eng.confirmUniformClean();
      eng.scrubHands(100);
      eng.removeDirtyTray();
      eng.approveCleanSurfaces('ambas');
      eng.equipUtensil('pinzas');
      eng.closeVitrine();
      dbg.tickSim(26);
      const startRes = eng.startShift();
      // Comanda #1: extraer 2 frescos y colocar >= 5 cm superficie-a-superficie
      const p1 = eng.extractFromVitrine('superior_fresco', 1);
      const p2 = eng.extractFromVitrine('superior_fresco', 1);
      if (p1.data) eng.placeOnTray(p1.data.id, { x: -0.105, z: 0.0, rotationY: 0 });
      if (p2.data) eng.placeOnTray(p2.data.id, { x: 0.105, z: 0.0, rotationY: 0 });
      dbg.openSheet(null);
      dbg.tickSim(0.5);
      return {
        shiftStarted: startRes.ok,
        phase: eng.getSnapshot().phase,
        spacingValid: eng.getSnapshot().traySpacing.valid,
        minGapCm: Number((eng.getSnapshot().traySpacing.minGapM * 100).toFixed(1)),
      };
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT_DIR, '04_16x9_servicio_comanda1.png') });
    const metricsGameplay = await page.evaluate(() => window.__GAME_METRICS__);

    // Recorrer Comandas #1 a #7 + Interrupción NOM-251 + Fase 2 (verificando todo end-to-end!)
    const e2eResult = await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      const snap1 = eng.getSnapshot();
      const c1Ids = snap1.pieces.filter((p) => p.orderId === 1).map((p) => p.id);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 } }, c1Ids);
      dbg.tickSim(15);
      c1Ids.forEach((id) => eng.moveToRestRack(id));
      dbg.tickSim(4.5);
      const r1 = eng.plateAndServe(1, c1Ids);

      // Comanda #2 (Horno rápido 40s, ignorando microondas)
      dbg.tickSim(10);
      const p2 = eng.extractFromVitrine('superior_fresco', 2).data;
      eng.placeOnTray(p2.id, { x: 0, z: 0, rotationY: 0.2 });
      eng.startBake(
        { equipment: 'horno_rapido', params: { presetPanaderia: true, temperatureC: 180, microwavePct: 20, hotAirPct: 60, poeDurationS: 40 } },
        [p2.id]
      );
      dbg.tickSim(7.5);
      eng.verifyRapidWarmCenter(p2.id);
      const r2 = eng.plateAndServe(2, [p2.id]);

      // Comanda #3 (Tostador 160°C + vigilar Min 3)
      dbg.tickSim(18);
      const p3 = eng.extractFromVitrine('superior_fresco', 3).data;
      eng.placeOnTray(p3.id, { x: 0, z: 0, rotationY: 0.2 });
      eng.startBake({ equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } }, [p3.id]);
      dbg.tickSim(12.4);
      const w3 = eng.watchToaster();
      dbg.tickSim(2.5);
      const r3 = eng.plateAndServe(3, [p3.id]);

      // Comanda #4 (Día anterior + Atomizador + Convección + Rejilla)
      dbg.tickSim(10);
      const p4 = eng.extractFromVitrine('inferior_ayer', 4).data;
      eng.placeOnTray(p4.id, { x: 0, z: 0, rotationY: 0.2 });
      eng.sprayPiece(p4.id);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 } }, [p4.id]);
      dbg.tickSim(15);
      eng.moveToRestRack(p4.id);
      dbg.tickSim(4.5);
      const r4 = eng.plateAndServe(4, [p4.id]);

      // Comanda #5 (PEPS Refrigeración + Rotación -18°C + Interrupción NOM-251)
      dbg.tickSim(12);
      const rot = eng.rotateFreezerLotToFridge('LOTE_C1');
      const p5a = eng.extractFromColdStorage('LOTE_A', 5).data;
      const p5b = eng.extractFromColdStorage('LOTE_A', 5).data;
      eng.placeOnTray(p5a.id, { x: -0.105, z: 0.0, rotationY: 0 });
      eng.placeOnTray(p5b.id, { x: 0.105, z: 0.0, rotationY: 0 });
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 } }, [p5a.id, p5b.id]);
      // Avanzar hasta interrupción NOM-251 (~128s de Fase 1)
      let guard = 0;
      while (!eng.getSnapshot().hygiene.interruptionTriggered && guard < 40) {
        dbg.tickSim(1);
        guard++;
      }
      const intTriggered = eng.getSnapshot().hygiene.interruptionTriggered;
      // Re-lavado hasta antebrazos
      eng.scrubHands(100);
      dbg.tickSim(15);
      eng.moveToRestRack(p5a.id);
      eng.moveToRestRack(p5b.id);
      dbg.tickSim(4.5);
      const r5 = eng.plateAndServe(5, [p5a.id, p5b.id]);

      // Comanda #6 (Corte sierra + Solo pan 2:30 + Relleno frío al emplatar)
      dbg.tickSim(10);
      const p6 = eng.extractFromVitrine('superior_fresco', 6).data;
      eng.placeOnTray(p6.id, { x: 0, z: 0, rotationY: 0.1 });
      const cutRes = eng.cutPiece(p6.id, 'cuchillo_sierra', 4);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 } }, [p6.id]);
      dbg.tickSim(11);
      eng.addFilling(p6.id, 'jamon_queso');
      const r6 = eng.plateAndServe(6, [p6.id]);

      // Comanda #7 (Relleno fundente abierto 165°C 4:30 + Sonda >= 65°C)
      dbg.tickSim(10);
      const p7 = eng.extractFromVitrine('superior_fresco', 7).data;
      eng.placeOnTray(p7.id, { x: 0, z: 0, rotationY: 0.0 });
      eng.cutPiece(p7.id, 'cuchillo_sierra', 0);
      eng.addFilling(p7.id, 'queso_gratinar');
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 } }, [p7.id]);
      dbg.tickSim(19);
      const probeRes = eng.probePiece(p7.id);
      dbg.setCameraZone('cutting');
      dbg.snapCamera();
      dbg.openSheet(null);
      return {
        r1: r1.ok, r2: r2.ok, w3: w3.ok, r3: r3.ok, r4: r4.ok,
        rot: rot.ok, intTriggered, r5: r5.ok,
        cutOk: cutRes.ok, r6: r6.ok,
        probeTemp: probeRes.data?.tempC, probePassed: probeRes.data?.passed,
        p7Id: p7.id,
      };
    });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, '05_16x9_corte_fundente_sonda.png') });

    // Servir Comanda #7 -> Fase 2 Cierre -> Auditar Pieza A y Merma Pieza B -> Resumen Final (3 estrellas 1000 pts!)
    const phase2Result = await page.evaluate((p7Id) => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      const r7 = eng.plateAndServe(7, [p7Id]);
      let g = 0;
      while (eng.getSnapshot().phase === 'servicio' && g < 120) {
        dbg.tickSim(1);
        g++;
      }
      const inCierre = eng.getSnapshot().phase === 'cierre';
      dbg.setCameraZone('audit');
      dbg.openSheet('audit');
      eng.inspectAuditPiece('pieza_a', true);
      const appA = eng.approveDisplayQuality('pieza_a');
      const wasteB = eng.logOperationalWaste('pieza_b', 'Vida útil > 15 min');
      return { r7: r7.ok, inCierre, appA: appA.ok, wasteB: wasteB.ok };
    }, e2eResult.p7Id);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT_DIR, '06_16x9_fase2_auditoria.png') });

    const finalEval = await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.finishSummary();
      dbg.tickSim(0.1);
      return eng.getSnapshot().evaluation;
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '07_16x9_resumen_final.png') });
    await ctx16.close();

    // ==================== 2. CAPTURE 9:16 MOBILE PORTRAIT (390x844) ====================
    const ctxMob = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const mpage = await ctxMob.newPage();
    mpage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mpage.on('pageerror', (err) => consoleErrors.push(`[mobile] ${err.message}`));

    await mpage.goto(url, { waitUntil: 'domcontentloaded' });
    await mpage.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
    await mpage.waitForTimeout(1200);
    await mpage.screenshot({ path: path.join(OUT_DIR, '08_9x16_mobile_title.png') });

    // Entrar al juego en móvil y comprobar botones táctiles >= 48px + paneo Frío/Encimera/Hornos
    await mpage.evaluate(() => {
      window.__POE_DEBUG__.skipTitle();
      window.__POE_DEBUG__.setShowcase(true);
      window.__POE_DEBUG__.setCameraZone('counter');
    });
    await mpage.waitForTimeout(650);
    await mpage.screenshot({ path: path.join(OUT_DIR, '09_9x16_mobile_encimera.png') });

    const touchAudit = await mpage.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const small = btns
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent?.trim() || b.id, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 46 || x.h < 46);
      return { totalVisibleButtons: btns.length, smallButtons: small, metrics: window.__GAME_METRICS__ };
    });

    await mpage.click('[data-pan="ovens"]');
    await mpage.evaluate(() => window.__POE_DEBUG__.snapCamera());
    await mpage.waitForTimeout(350);
    await mpage.screenshot({ path: path.join(OUT_DIR, '10_9x16_mobile_hornos.png') });

    await mpage.click('[data-pan="cold"]');
    await mpage.evaluate(() => window.__POE_DEBUG__.snapCamera());
    await mpage.waitForTimeout(350);
    await mpage.screenshot({ path: path.join(OUT_DIR, '11_9x16_mobile_frio.png') });
    await ctxMob.close();

    const report = {
      iteration: ITER,
      consoleErrors,
      networkErrors,
      metricsShowcase,
      metricsGameplay,
      phase1Check,
      e2eResult,
      phase2Result,
      finalEval,
      touchAudit,
      outputDir: OUT_DIR,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));

    if (consoleErrors.length > 0 || networkErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGKILL');
    process.exit(process.exitCode ?? 0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
