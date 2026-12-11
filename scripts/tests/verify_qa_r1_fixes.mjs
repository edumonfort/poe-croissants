import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const useGpuWindow = Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) && process.env.PW_HEADLESS !== '1';

const GAME_DIR =
  '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game';
const PORT = 4180;
const URL = `http://127.0.0.1:${PORT}/`;
const SCREENSHOT_DIR = path.join(GAME_DIR, 'dream-loop', 'qa-r1-fixes');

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

async function waitFrames(page, count = 2) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          i += 1;
          if (i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

async function measureButtons(page, rootSelector = null) {
  return page.evaluate((sel) => {
    const root = sel ? document.querySelector(sel) : document;
    if (!root) {
      return {
        foundRoot: false,
        totalVisible: 0,
        minWidth: null,
        minHeight: null,
        below47_5Count: 0,
        below47_5: [],
        below48Count: 0,
        below48: [],
        buttons: [],
      };
    }

    const buttons = Array.from(root.querySelectorAll('button'));
    const visibleButtons = [];

    for (const btn of buttons) {
      const style = window.getComputedStyle(btn);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) === 0
      ) {
        continue;
      }
      const rect = btn.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const entry = {
        id: btn.id || null,
        className: btn.className || '',
        dataset: { ...btn.dataset },
        text: (btn.textContent || '').replace(/\s+/g, ' ').trim(),
        width: Number(rect.width.toFixed(2)),
        height: Number(rect.height.toFixed(2)),
        left: Number(rect.left.toFixed(2)),
        top: Number(rect.top.toFixed(2)),
        right: Number(rect.right.toFixed(2)),
        bottom: Number(rect.bottom.toFixed(2)),
      };
      visibleButtons.push(entry);
    }

    const below47_5 = visibleButtons.filter(
      (b) => b.width < 47.5 || b.height < 47.5
    );
    const below48 = visibleButtons.filter((b) => b.width < 48 || b.height < 48);

    const minWidth =
      visibleButtons.length > 0
        ? Math.min(...visibleButtons.map((b) => b.width))
        : null;
    const minHeight =
      visibleButtons.length > 0
        ? Math.min(...visibleButtons.map((b) => b.height))
        : null;

    return {
      foundRoot: true,
      totalVisible: visibleButtons.length,
      minWidth,
      minHeight,
      below47_5Count: below47_5.length,
      below47_5,
      below48Count: below48.length,
      below48,
      buttons: visibleButtons,
    };
  }, rootSelector);
}

function attachListeners(page, label, consoleErrors, pageErrors, httpErrors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push({ scenario: label, text: msg.text() });
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push({ scenario: label, message: err.message });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push({
        scenario: label,
        status: res.status(),
        url: res.url(),
      });
    }
  });
}

const logStep = (msg) => {
  process.stderr.write(`[${new Date().toISOString()}] ${msg}\n`);
};

async function runScenarioA(browser, sharedErrors) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  attachListeners(
    page,
    'scenarioA_mobile_390x844',
    sharedErrors.consoleErrors,
    sharedErrors.pageErrors,
    sharedErrors.httpErrors
  );

  const report = {
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    steps: {},
    assertions: {},
    screenshots: {},
  };

  try {
    logStep('A.1: goto');
    // 1. Abrir URL, esperar __GAME_METRICS__ && __POE_ENGINE__, pulsar #btn-start-game
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__GAME_METRICS__ && window.__POE_ENGINE__ && window.__POE_DEBUG__),
      { timeout: 25000 }
    );
    await page.locator('#btn-start-game').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#btn-start-game').click();
    await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 8000 });
    await waitFrames(page, 2);

    // 2. Medición touch targets en apertura sheet
    const aperturaButtons = await measureButtons(page, '.poe-sheet');
    report.steps.aperturaTouchTargets = aperturaButtons;
    report.assertions.aperturaAllButtonsGte47_5 = aperturaButtons.below47_5Count === 0;
    report.assertions.aperturaAllButtonsGte48 = aperturaButtons.below48Count === 0;

    // 3. Cerrar sheet #sh-close dejando NOM-251 pendiente
    await page.locator('#sh-close').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });
    await waitFrames(page, 2);

    // 4. Verificar pill Pendiente NOM-251 en 1 sola línea y sin solape
    const hudLayout = await page.evaluate(() => {
      const pill = document.querySelector('.status-pill');
      const progressCard = document.querySelector('.hud-progress-card');
      const toolsCard = document.querySelector('.hud-tools-card');

      const pillRect = pill ? pill.getBoundingClientRect() : null;
      const progressRect = progressCard ? progressCard.getBoundingClientRect() : null;
      const toolsRect = toolsCard ? toolsCard.getBoundingClientRect() : null;

      let textClientRectsLength = null;
      if (pill) {
        const walker = document.createTreeWalker(pill, NodeFilter.SHOW_TEXT);
        const rects = [];
        let node;
        while ((node = walker.nextNode())) {
          if (node.textContent && node.textContent.trim().length > 0) {
            const range = document.createRange();
            range.selectNodeContents(node);
            rects.push(...range.getClientRects());
          }
        }
        textClientRectsLength = rects.length;
      }

      return {
        pillText: pill ? pill.textContent?.replace(/\s+/g, ' ').trim() : null,
        pillRect: pillRect
          ? {
              width: Number(pillRect.width.toFixed(2)),
              height: Number(pillRect.height.toFixed(2)),
              top: Number(pillRect.top.toFixed(2)),
              bottom: Number(pillRect.bottom.toFixed(2)),
              left: Number(pillRect.left.toFixed(2)),
              right: Number(pillRect.right.toFixed(2)),
            }
          : null,
        textClientRectsLength,
        progressRect: progressRect
          ? {
              left: Number(progressRect.left.toFixed(2)),
              right: Number(progressRect.right.toFixed(2)),
              top: Number(progressRect.top.toFixed(2)),
              bottom: Number(progressRect.bottom.toFixed(2)),
              width: Number(progressRect.width.toFixed(2)),
              height: Number(progressRect.height.toFixed(2)),
            }
          : null,
        toolsRect: toolsRect
          ? {
              left: Number(toolsRect.left.toFixed(2)),
              right: Number(toolsRect.right.toFixed(2)),
              top: Number(toolsRect.top.toFixed(2)),
              bottom: Number(toolsRect.bottom.toFixed(2)),
              width: Number(toolsRect.width.toFixed(2)),
              height: Number(toolsRect.height.toFixed(2)),
            }
          : null,
        noHorizontalOverlap:
          progressRect && toolsRect ? progressRect.right <= toolsRect.left : false,
        gapPx:
          progressRect && toolsRect
            ? Number((toolsRect.left - progressRect.right).toFixed(2))
            : null,
      };
    });
    report.steps.hudPillAndOverlap = hudLayout;
    report.assertions.pillContainsPendienteNom251 = Boolean(
      hudLayout.pillText && hudLayout.pillText.includes('Pendiente NOM-251')
    );
    report.assertions.pillSingleLineHeightLte24 = Boolean(
      hudLayout.pillRect && hudLayout.pillRect.height <= 24
    );
    report.assertions.pillSingleLineTextRectsEq1 =
      hudLayout.textClientRectsLength === 1;
    report.assertions.hudNoOverlap = hudLayout.noHorizontalOverlap === true;

    // 5. Medición touch targets en HUD móvil principal
    const mainHudButtons = await measureButtons(page, null);
    report.steps.mainHudTouchTargets = mainHudButtons;
    report.assertions.mainHudAllButtonsGte47_5 = mainHudButtons.below47_5Count === 0;
    report.assertions.mainHudAllButtonsGte48 = mainHudButtons.below48Count === 0;

    logStep('A.6: click [data-pan="cold"]');
    // 6. Zona Frío en móvil 390x844
    await page.locator('[data-pan="cold"]').click();
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__POE_DEBUG__.snapCamera();
    });
    await waitFrames(page, 3);
    const frioScreenshotPath = path.join(SCREENSHOT_DIR, 'qa_r1_mobile_frio.png');
    await page.screenshot({ path: frioScreenshotPath });
    const mobileFrioMetrics = await page.evaluate(() => window.__GAME_METRICS__);
    report.steps.mobileFrioMetrics = mobileFrioMetrics;
    report.screenshots.mobileFrio = frioScreenshotPath;
    report.assertions.mobileFrioCaptured = fs.existsSync(frioScreenshotPath);

    logStep('A.7: openSheet(oven_convection)');
    // 7. Medición touch targets en oven_convection sheet
    await page.evaluate(() => {
      window.__POE_DEBUG__.openSheet('oven_convection');
    });
    await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 5000 });
    await waitFrames(page, 2);
    const ovenConvectionButtons = await measureButtons(page, '.poe-sheet');
    report.steps.ovenConvectionTouchTargets = ovenConvectionButtons;
    report.assertions.ovenConvectionZeroBelow48 = ovenConvectionButtons.below48Count === 0;
    report.assertions.ovenConvectionZeroBelow47_5 = ovenConvectionButtons.below47_5Count === 0;

    logStep('A.7b: openSheet(null)');
    await page.evaluate(() => {
      window.__POE_DEBUG__.openSheet(null);
    });
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });

    logStep('A.8: phase2Setup');
    // 8. Avanzar limpiamente a Fase 2 (cierre) con partida óptima 1000 pts
    const phase2Setup = await page.evaluate(() => {
      const engine = window.__POE_ENGINE__;
      const startSnap = engine.getSnapshot();
      const startElapsed = startSnap.elapsedS;

      const mustOk = (label, res) => {
        if (!res || !res.ok) {
          throw new Error(
            `[${label}] failed: ${JSON.stringify(res)} | snap=${JSON.stringify({
              phase: engine.getSnapshot().phase,
              elapsedS: engine.getSnapshot().elapsedS,
              hygiene: engine.getSnapshot().hygiene,
              missing: engine.getMissingAperturaSteps(),
            })}`
          );
        }
        return res.data;
      };

      // Fase 0: completar Apertura NOM-251 y llegar a 45 s
      engine.removeJewelry('reloj');
      engine.removeJewelry('anillo');
      engine.removeJewelry('pulsera');
      engine.equipPPE('cofia');
      engine.equipPPE('cubrebocas');
      engine.confirmUniformClean();
      engine.scrubHands(50);
      engine.scrubHands(50);
      engine.removeDirtyTray();
      engine.approveCleanSurfaces('ambas');
      engine.equipUtensil('pinzas');
      engine.closeVitrine();

      const afterStepsSnap = engine.getSnapshot();
      if (afterStepsSnap.phase === 'apertura') {
        if (afterStepsSnap.elapsedS >= 25) {
          mustOk('startShift', engine.startShift());
        } else {
          engine.tick(Math.max(0.1, 45 - afterStepsSnap.elapsedS + 0.05));
          if (engine.getSnapshot().phase === 'apertura') {
            mustOk('startShiftAfterTick', engine.startShift());
          }
        }
      }

      // Comanda #1 (x2 frescos, Convección >= 3 cm, 3:30 + 1:00 rejilla)
      const c1a = mustOk('extract c1a', engine.extractFromVitrine('superior_fresco', 1));
      const c1b = mustOk('extract c1b', engine.extractFromVitrine('superior_fresco', 1));
      engine.placeOnTray(c1a.id, { x: -0.09, z: 0 });
      engine.placeOnTray(c1b.id, { x: 0.09, z: 0 });
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c1a.id, c1b.id]
      );
      engine.tick(14);
      engine.moveToRestRack(c1a.id);
      engine.moveToRestRack(c1b.id);
      engine.tick(4);
      const r1 = engine.plateAndServe(1, [c1a.id, c1b.id]);

      // Comanda #2 (x1 fresco, Horno rápido 40 s = 7 s reales + check tibio)
      const c2 = engine.extractFromVitrine('superior_fresco', 2).data;
      engine.startBake(
        {
          equipment: 'horno_rapido',
          params: {
            presetPanaderia: true,
            temperatureC: 180,
            microwavePct: 20,
            hotAirPct: 60,
            poeDurationS: 40,
          },
        },
        [c2.id]
      );
      engine.tick(7);
      engine.verifyRapidWarmCenter(c2.id);
      const r2 = engine.plateAndServe(2, [c2.id]);

      // Comanda #3 (llega a 90 s)
      engine.tick(20);
      const c3 = engine.extractFromVitrine('superior_fresco', 3).data;
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [c3.id]
      );
      engine.tick(12.5);
      engine.watchToaster();
      engine.tick(1.5);
      const r3 = engine.plateAndServe(3, [c3.id]);

      // Comanda #4 (llega a 110 s)
      engine.tick(6);
      const c4 = engine.extractFromVitrine('inferior_ayer', 4).data;
      engine.sprayPiece(c4.id);
      engine.sprayPiece(c4.id);
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c4.id]
      );
      engine.tick(14);
      engine.moveToRestRack(c4.id);
      engine.tick(4);
      const r4 = engine.plateAndServe(4, [c4.id]);

      // Comanda #5 (llega a 140 s)
      engine.tick(12);
      const c5a = engine.extractFromColdStorage('LOTE_A', 5).data;
      const c5b = engine.extractFromColdStorage('LOTE_A', 5).data;
      engine.rotateFreezerLotToFridge('LOTE_C1');
      engine.placeOnTray(c5a.id, { x: -0.09, z: 0 });
      engine.placeOnTray(c5b.id, { x: 0.09, z: 0 });
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
        },
        [c5a.id, c5b.id]
      );

      // Interrupción NOM-251 a 173 s (tick 33)
      engine.tick(33);
      engine.scrubHands(50);
      engine.scrubHands(50);

      // Comanda #5 a rejilla y servir
      engine.moveToRestRack(c5a.id);
      engine.moveToRestRack(c5b.id);
      engine.tick(4);
      const r5 = engine.plateAndServe(5, [c5a.id, c5b.id]);

      // Comanda #6 (llega a 188 s)
      engine.tick(11);
      const c6 = engine.extractFromVitrine('superior_fresco', 6).data;
      engine.cutPiece(c6.id, 'cuchillo_sierra', 5);
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
        },
        [c6.id]
      );
      engine.tick(10);
      engine.addFilling(c6.id, 'ensalada');
      const r6 = engine.plateAndServe(6, [c6.id]);

      // Comanda #7 (llega a 211 s)
      engine.tick(13);
      const c7 = engine.extractFromVitrine('superior_fresco', 7).data;
      engine.addFilling(c7.id, 'chocolate');
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
        },
        [c7.id]
      );
      engine.tick(18);
      engine.probePiece(c7.id);
      const r7 = engine.plateAndServe(7, [c7.id]);

      const snap = engine.getSnapshot();
      window.__POE_DEBUG__.tickSim(0);
      return {
        startElapsed,
        phase: snap.phase,
        elapsedS: snap.elapsedS,
        overtimeActive: snap.overtimeActive,
        audit: snap.audit,
        ordersServedOk: [r1.ok, r2.ok, r3.ok, r4.ok, r5.ok, r6.ok, r7.ok],
      };
    });
    report.steps.phase2Setup = phase2Setup;
    report.assertions.enteredCierreCleanly =
      phase2Setup.phase === 'cierre' &&
      !phase2Setup.audit.piezaAApproved &&
      !phase2Setup.audit.piezaBWasteLogged;

    await waitFrames(page, 2);

    logStep('A.8b: click #qa-audit');
    // Pulsar #qa-audit para abrir sheet de auditoría
    const qaAuditBtn = page.locator('#qa-audit');
    await qaAuditBtn.waitFor({ state: 'visible', timeout: 5000 });
    await qaAuditBtn.click();
    await page.locator('.poe-sheet #btn-waste-b').waitFor({ state: 'visible', timeout: 5000 });
    await waitFrames(page, 2);
    logStep('A.8c: audit sheet opened');

    // Medir todos los <button> visibles en el sheet audit
    const auditButtons = await measureButtons(page, '.poe-sheet');
    report.steps.auditTouchTargets = auditButtons;
    report.assertions.auditZeroBelow48 = auditButtons.below48Count === 0;
    report.assertions.auditZeroBelow47_5 = auditButtons.below47_5Count === 0;

    // Prueba negativa 1: pulsar #btn-waste-b sin elegir chip de motivo
    await page.locator('#btn-waste-b').click();
    await waitFrames(page, 2);
    const afterNeg1 = await page.evaluate(
      () => window.__POE_ENGINE__.getSnapshot().audit.piezaBWasteLogged
    );
    report.assertions.negTest1NoReasonBlocked = afterNeg1 === false;

    // Prueba negativa 2: elegir "Puntas quemadas (sin vigilar Min 3)" y luego #btn-waste-b
    await page
      .locator('[data-waste-reason="Puntas quemadas (sin vigilar Min 3)"]')
      .click();
    await waitFrames(page, 2);
    await page.locator('#btn-waste-b').click();
    await waitFrames(page, 2);
    const afterNeg2 = await page.evaluate(
      () => window.__POE_ENGINE__.getSnapshot().audit.piezaBWasteLogged
    );
    report.assertions.negTest2WrongReasonBlocked = afterNeg2 === false;

    // Prueba positiva: elegir "Vida útil > 15 min", verificar .selected, capturar screenshot
    const rightReasonChip = page.locator('[data-waste-reason="Vida útil > 15 min"]');
    await rightReasonChip.click();
    await waitFrames(page, 2);
    const hasSelectedClass = await rightReasonChip.evaluate((el) =>
      el.classList.contains('selected')
    );
    report.assertions.posTestChipSelectedClass = hasSelectedClass === true;

    const auditScreenshotPath = path.join(SCREENSHOT_DIR, 'qa_r1_audit_sheet.png');
    await page.screenshot({ path: auditScreenshotPath });
    report.screenshots.auditSheet = auditScreenshotPath;
    report.assertions.auditSheetCaptured = fs.existsSync(auditScreenshotPath);

    // Pulsar #btn-waste-b -> verificar piezaBWasteLogged === true
    await page.locator('#btn-waste-b').click();
    await waitFrames(page, 2);
    const afterPosWaste = await page.evaluate(
      () => window.__POE_ENGINE__.getSnapshot().audit.piezaBWasteLogged
    );
    report.assertions.posTestWasteLogged = afterPosWaste === true;

    // Pulsar #btn-insp-a y luego #btn-ok-a
    await page.locator('#btn-insp-a').click();
    await waitFrames(page, 2);
    await page.locator('#btn-ok-a').click();
    await waitFrames(page, 2);

    // Verificar si requiere avanzar los 12s de CIERRE_SUMMARY_S para pasar a 'resumen'
    const immediateAfterOkA = await page.evaluate(() => {
      const s = window.__POE_ENGINE__.getSnapshot();
      return { phase: s.phase, audit: s.audit };
    });
    if (immediateAfterOkA.phase === 'cierre' && immediateAfterOkA.audit.summaryStarted) {
      await page.evaluate(() => {
        window.__POE_DEBUG__.tickSim(12.2);
      });
    }

    await page
      .locator('[data-testid="summary-screen"]')
      .waitFor({ state: 'visible', timeout: 15000 });
    await waitFrames(page, 2);

    const summarySnap = await page.evaluate(() => {
      const s = window.__POE_ENGINE__.getSnapshot();
      const el = document.querySelector('[data-testid="summary-screen"]');
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        phase: s.phase,
        elapsedS: s.elapsedS,
        score: s.score,
        stars: s.evaluation.stars,
        tierLabel: s.evaluation.tierLabel,
        optimalOrdersCount: s.evaluation.optimalOrdersCount,
        failedRules: s.evaluation.failedRules,
        summaryVisible: Boolean(rect && rect.width > 0 && rect.height > 0),
        immediatePhaseAfterOkA: null,
      };
    });
    summarySnap.immediatePhaseAfterOkA = immediateAfterOkA.phase;
    report.steps.summaryResult = summarySnap;

    report.assertions.summaryPhaseIsResumen = summarySnap.phase === 'resumen';
    report.assertions.summaryScoreIs1000 = summarySnap.score.total === 1000;
    report.assertions.summaryStarsIs3 = summarySnap.stars === 3;
    report.assertions.summaryScreenVisible = summarySnap.summaryVisible === true;

    logStep('A.8d: summary_1000 screenshot');
    const summaryScreenshotPath = path.join(SCREENSHOT_DIR, 'qa_r1_summary_1000.png');
    await page.screenshot({ path: summaryScreenshotPath });
    report.screenshots.summary1000 = summaryScreenshotPath;
    report.assertions.summary1000Captured = fs.existsSync(summaryScreenshotPath);
  } finally {
    await context.close();
  }

  return report;
}

async function runScenarioB(browser, sharedErrors) {
  logStep('B.0: start scenario B');
  const context = await browser.newContext({
    viewport: { width: 1344, height: 756 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachListeners(
    page,
    'scenarioB_desktop_1344x756',
    sharedErrors.consoleErrors,
    sharedErrors.pageErrors,
    sharedErrors.httpErrors
  );

  const report = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };

  try {
    // 1. Abrir URL, pulsar #btn-start-game, completar Apertura NOM-251 y Comanda #1 hasta activar Comanda #2
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__GAME_METRICS__ && window.__POE_ENGINE__ && window.__POE_DEBUG__),
      { timeout: 25000 }
    );
    await page.locator('#btn-start-game').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#btn-start-game').click();
    await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 8000 });

    const comanda2Setup = await page.evaluate(() => {
      const engine = window.__POE_ENGINE__;
      engine.removeJewelry('reloj');
      engine.removeJewelry('anillo');
      engine.removeJewelry('pulsera');
      engine.equipPPE('cofia');
      engine.equipPPE('cubrebocas');
      engine.confirmUniformClean();
      engine.scrubHands(50);
      engine.scrubHands(50);
      engine.removeDirtyTray();
      engine.approveCleanSurfaces('ambas');
      engine.equipUtensil('pinzas');
      engine.closeVitrine();

      const remApertura = Math.max(0.1, 45 - engine.getSnapshot().elapsedS + 0.05);
      engine.tick(remApertura);
      if (engine.getSnapshot().phase === 'apertura') {
        engine.startShift();
      }

      const c1a = engine.extractFromVitrine('superior_fresco', 1).data;
      const c1b = engine.extractFromVitrine('superior_fresco', 1).data;
      engine.placeOnTray(c1a.id, { x: -0.09, z: 0 });
      engine.placeOnTray(c1b.id, { x: 0.09, z: 0 });
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c1a.id, c1b.id]
      );
      engine.tick(14);
      engine.moveToRestRack(c1a.id);
      engine.moveToRestRack(c1b.id);
      engine.tick(4);
      const r1 = engine.plateAndServe(1, [c1a.id, c1b.id]);

      const snap = engine.getSnapshot();
      const ord2 = snap.orders.find((o) => o.orderId === 2);
      window.__POE_DEBUG__.tickSim(0);
      return {
        phase: snap.phase,
        elapsedS: snap.elapsedS,
        order1ServedOk: r1.ok,
        order2: ord2,
      };
    });
    report.steps.comanda2Setup = comanda2Setup;
    report.assertions.order2Active =
      comanda2Setup.order2?.orderId === 2 && comanda2Setup.order2?.status === 'activa';

    // 2. Cerrar cualquier sheet, esperar 3 frames y comprobar [data-testid="microwave-trap-badge"]
    await page.evaluate(() => {
      window.__POE_DEBUG__.openSheet(null);
    });
    await waitFrames(page, 3);

    const badgeInfo = await page.evaluate(() => {
      const badge = document.querySelector('[data-testid="microwave-trap-badge"]');
      if (!badge) return { found: false };
      const style = window.getComputedStyle(badge);
      const rect = badge.getBoundingClientRect();
      return {
        found: true,
        visible:
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          parseFloat(style.opacity) > 0 &&
          rect.width > 0 &&
          rect.height > 0,
        text: badge.textContent?.replace(/\s+/g, ' ').trim() || '',
        rect: {
          left: Number(rect.left.toFixed(2)),
          top: Number(rect.top.toFixed(2)),
          right: Number(rect.right.toFixed(2)),
          bottom: Number(rect.bottom.toFixed(2)),
          width: Number(rect.width.toFixed(2)),
          height: Number(rect.height.toFixed(2)),
        },
        insideViewport1344x756:
          rect.left >= 0 &&
          rect.top >= 0 &&
          rect.right <= 1344 &&
          rect.bottom <= 756,
      };
    });
    report.steps.microwaveTrapBadge = badgeInfo;
    report.assertions.badgeVisible = Boolean(badgeInfo.found && badgeInfo.visible);
    report.assertions.badgeInsideViewport = Boolean(badgeInfo.insideViewport1344x756);
    report.assertions.badgeContainsAtajo15s = Boolean(
      badgeInfo.text && badgeInfo.text.includes('Atajo 15 s')
    );

    const badgeScreenshotPath = path.join(
      SCREENSHOT_DIR,
      'qa_r1_comanda2_trap_badge.png'
    );
    await page.screenshot({ path: badgeScreenshotPath });
    report.screenshots.comanda2TrapBadge = badgeScreenshotPath;
    report.assertions.comanda2BadgeCaptured = fs.existsSync(badgeScreenshotPath);

    // 3. Pulsar [data-testid="microwave-trap-badge"] y verificar sheet de microondas
    let badgeClickMethod = 'locator.click';
    let badgeNormalClickError = null;
    try {
      await page
        .locator('[data-testid="microwave-trap-badge"]')
        .click({ timeout: 5000 });
    } catch (clickErr) {
      badgeNormalClickError =
        clickErr instanceof Error ? clickErr.message : String(clickErr);
      badgeClickMethod = 'mouse.click_fallback';
      if (badgeInfo.rect) {
        const cx = badgeInfo.rect.left + badgeInfo.rect.width / 2;
        const cy = badgeInfo.rect.top + badgeInfo.rect.height / 2;
        await page.mouse.click(cx, cy);
      }
    }

    let sheetOpenedAfterClick = false;
    try {
      await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 3000 });
      sheetOpenedAfterClick = true;
    } catch {
      sheetOpenedAfterClick = false;
    }

    // Si mouse.click tampoco abrió el sheet (por recreación DOM en rAF), probar click síncrono DOM para inspeccionar el sheet
    let syncDomClickOpened = false;
    if (!sheetOpenedAfterClick) {
      badgeClickMethod = 'dom_sync_click_fallback';
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="microwave-trap-badge"]');
        if (el) el.click();
      });
      try {
        await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 3000 });
        syncDomClickOpened = true;
      } catch {
        syncDomClickOpened = false;
      }
    }
    await waitFrames(page, 2);

    const microwaveSheetInfo = await page.evaluate(() => {
      const sheet = document.querySelector('.poe-sheet');
      const text = sheet ? sheet.textContent?.replace(/\s+/g, ' ').trim() || '' : '';
      return {
        found: Boolean(sheet),
        text,
        containsMicroondas: /Microondas/i.test(text),
        containsProhibidoOrProhibicion: /prohibi/i.test(text),
        containsExactProhibido: /Prohibido/i.test(text),
      };
    });
    report.steps.microwaveSheet = {
      ...microwaveSheetInfo,
      badgeClickMethod,
      badgeNormalClickOk: badgeNormalClickError === null,
      badgeNormalClickError,
      sheetOpenedAfterClick,
      syncDomClickOpened,
    };
    report.assertions.badgeNormalClickOk = badgeNormalClickError === null;
    report.assertions.microwaveSheetOpened =
      badgeNormalClickError === null && microwaveSheetInfo.found;
    report.assertions.microwaveSheetContainsMicroondas =
      microwaveSheetInfo.containsMicroondas;
    report.assertions.microwaveSheetContainsProhibicion =
      microwaveSheetInfo.containsProhibidoOrProhibicion;

    // 4. Registrar window.__GAME_METRICS__ en 1344x756
    const desktopMetrics = await page.evaluate(() => window.__GAME_METRICS__);
    report.steps.desktopMetrics = desktopMetrics;
  } finally {
    await context.close();
  }

  return report;
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const viteBin = path.join(GAME_DIR, 'node_modules', '.bin', 'vite');
  const server = spawn(
    viteBin,
    ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: GAME_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let serverStderr = '';
  server.stderr?.on('data', (chunk) => {
    serverStderr += chunk.toString();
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

    const sharedErrors = {
      consoleErrors: [],
      pageErrors: [],
      httpErrors: [],
    };

    const scenarioA = await runScenarioA(browser, sharedErrors);
    const scenarioB = await runScenarioB(browser, sharedErrors);

    const zeroConsoleErrors = sharedErrors.consoleErrors.length === 0;
    const zeroPageErrors = sharedErrors.pageErrors.length === 0;
    const zeroHttpErrors = sharedErrors.httpErrors.length === 0;

    const allAssertions = {
      ...Object.fromEntries(
        Object.entries(scenarioA.assertions).map(([k, v]) => [`A.${k}`, v])
      ),
      ...Object.fromEntries(
        Object.entries(scenarioB.assertions).map(([k, v]) => [`B.${k}`, v])
      ),
      zeroConsoleErrors,
      zeroPageErrors,
      zeroHttpErrors,
    };

    const failedAssertions = Object.entries(allAssertions)
      .filter(([, v]) => v !== true)
      .map(([k]) => k);

    const ok = failedAssertions.length === 0;
    if (!ok) exitCode = 1;

    const output = {
      ok,
      port: PORT,
      failedAssertions,
      errors: sharedErrors,
      scenarioA,
      scenarioB,
    };

    console.log(JSON.stringify(output, null, 2));
  } catch (err) {
    exitCode = 1;
    console.error(
      JSON.stringify(
        {
          ok: false,
          port: PORT,
          fatalError: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
          serverStderr,
        },
        null,
        2
      )
    );
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        // ignore
      }
    }
    try {
      server.kill('SIGKILL');
    } catch {
      // ignore
    }
    process.exit(exitCode);
  }
}

main();
