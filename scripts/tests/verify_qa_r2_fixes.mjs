import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const useGpuWindow = Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) && process.env.PW_HEADLESS !== '1';

const GAME_DIR =
  '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game';
const PORT = 4181;
const URL = `http://127.0.0.1:${PORT}/`;
const SCREENSHOT_DIR = path.join(GAME_DIR, 'dream-loop', 'qa-r2-fixes');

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

function attachListeners(page, label, sharedErrors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      sharedErrors.consoleErrors.push({ scenario: label, text: msg.text() });
    }
  });
  page.on('pageerror', (err) => {
    sharedErrors.pageErrors.push({ scenario: label, message: err.message });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      sharedErrors.httpErrors.push({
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

async function startFreshGame(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => Boolean(window.__GAME_METRICS__ && window.__POE_ENGINE__ && window.__POE_DEBUG__),
    { timeout: 25000 }
  );
  await page.locator('#btn-start-game').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#btn-start-game').click();
  await page.locator('.poe-sheet').waitFor({ state: 'visible', timeout: 8000 });
  await waitFrames(page, 2);
}

async function advanceFromAperturaToOrder5(page) {
  const setup = await page.evaluate(() => {
    const engine = window.__POE_ENGINE__;
    const mustOk = (label, res) => {
      if (!res || !res.ok) {
        throw new Error(`[${label}] failed: ${JSON.stringify(res)}`);
      }
      return res.data;
    };

    // Fase 0: Apertura NOM-251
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

    const afterApertura = engine.getSnapshot();
    if (afterApertura.phase === 'apertura') {
      if (afterApertura.elapsedS >= 25) {
        mustOk('startShift', engine.startShift());
      } else {
        engine.tick(Math.max(0.1, 45 - afterApertura.elapsedS + 0.05));
        if (engine.getSnapshot().phase === 'apertura') {
          mustOk('startShiftAfterTick', engine.startShift());
        }
      }
    }

    // Comanda #1 (x2 frescos)
    const c1a = mustOk('extract c1a', engine.extractFromVitrine('superior_fresco', 1));
    const c1b = mustOk('extract c1b', engine.extractFromVitrine('superior_fresco', 1));
    engine.placeOnTray(c1a.id, { x: -0.09, z: 0 });
    engine.placeOnTray(c1b.id, { x: 0.09, z: 0 });
    mustOk(
      'bake c1',
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c1a.id, c1b.id]
      )
    );
    engine.tick(14);
    engine.moveToRestRack(c1a.id);
    engine.moveToRestRack(c1b.id);
    engine.tick(4);
    const r1 = mustOk('serve c1', engine.plateAndServe(1, [c1a.id, c1b.id]));

    // Comanda #2 (x1 fresco, Horno rápido)
    const c2 = mustOk('extract c2', engine.extractFromVitrine('superior_fresco', 2));
    mustOk(
      'bake c2',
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
      )
    );
    engine.tick(7);
    engine.verifyRapidWarmCenter(c2.id);
    const r2 = mustOk('serve c2', engine.plateAndServe(2, [c2.id]));

    // Comanda #3 (llega a 90 s, tostador)
    engine.tick(20);
    const c3 = mustOk('extract c3', engine.extractFromVitrine('superior_fresco', 3));
    mustOk(
      'bake c3',
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [c3.id]
      )
    );
    engine.tick(12.5);
    engine.watchToaster();
    engine.tick(1.5);
    const r3 = mustOk('serve c3', engine.plateAndServe(3, [c3.id]));

    // Comanda #4 (llega a 110 s, día anterior)
    engine.tick(6);
    const c4 = mustOk('extract c4', engine.extractFromVitrine('inferior_ayer', 4));
    engine.sprayPiece(c4.id);
    engine.sprayPiece(c4.id);
    mustOk(
      'bake c4',
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c4.id]
      )
    );
    engine.tick(14);
    engine.moveToRestRack(c4.id);
    engine.tick(4);
    const r4 = mustOk('serve c4', engine.plateAndServe(4, [c4.id]));

    // Llegar a Comanda #5 activa (140 s)
    engine.tick(12);
    window.__POE_DEBUG__.openSheet(null);
    window.__POE_DEBUG__.tickSim(0);

    const snap = engine.getSnapshot();
    const ord5 = snap.orders.find((o) => o.orderId === 5);
    return {
      phase: snap.phase,
      elapsedS: snap.elapsedS,
      servedOrdersOk: [Boolean(r1), Boolean(r2), Boolean(r3), Boolean(r4)],
      order5: ord5,
    };
  });

  await waitFrames(page, 2);
  return setup;
}

async function runCheck1(browser, sharedErrors) {
  logStep('Check 1 (M-5): Apertura vitrine badge vs HUD');
  const context = await browser.newContext({
    viewport: { width: 1344, height: 756 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachListeners(page, 'check1_apertura_badges', sharedErrors);

  const result = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };

  try {
    await startFreshGame(page);

    // Cerrar #sh-close dejando vitrina abierta y Apertura activa
    await page.locator('#sh-close').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });
    await waitFrames(page, 4);

    const badgeCheck = await page.evaluate(() => {
      const snap = window.__POE_ENGINE__.getSnapshot();
      const hudCard = document.querySelector('.hud-progress-card');
      const hudRect = hudCard ? hudCard.getBoundingClientRect() : null;

      const toPlainRect = (r) =>
        r
          ? {
              left: Number(r.left.toFixed(2)),
              top: Number(r.top.toFixed(2)),
              right: Number(r.right.toFixed(2)),
              bottom: Number(r.bottom.toFixed(2)),
              width: Number(r.width.toFixed(2)),
              height: Number(r.height.toFixed(2)),
            }
          : null;

      const rectsOverlap = (a, b) => {
        if (!a || !b) return false;
        return !(
          a.right <= b.left ||
          a.left >= b.right ||
          a.bottom <= b.top ||
          a.top >= b.bottom
        );
      };

      const badgeEls = Array.from(document.querySelectorAll('.world-badge'));
      const visibleBadges = badgeEls
        .map((el) => {
          const style = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const visible =
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            parseFloat(style.opacity) > 0 &&
            rect.width > 0 &&
            rect.height > 0;
          const plain = toPlainRect(rect);
          return {
            visible,
            text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
            rect: plain,
            overlapsHudProgressCard: visible ? rectsOverlap(rect, hudRect) : false,
          };
        })
        .filter((b) => b.visible);

      const vitrineBadge = visibleBadges.find((b) => b.text.includes('Cerrar vitrina')) || null;

      return {
        phase: snap.phase,
        vitrineIsOpen: snap.vitrine.isOpen,
        hudProgressRect: toPlainRect(hudRect),
        visibleBadgesCount: visibleBadges.length,
        visibleBadges,
        vitrineBadge,
        anyBadgeOverlapsHud: visibleBadges.some((b) => b.overlapsHudProgressCard),
      };
    });

    result.steps.badgeCheck = badgeCheck;
    result.assertions.phaseIsApertura = badgeCheck.phase === 'apertura';
    result.assertions.vitrineIsOpen = badgeCheck.vitrineIsOpen === true;
    result.assertions.hasCerrarVitrinaBadge = Boolean(badgeCheck.vitrineBadge);
    result.assertions.noBadgeOverlapsHudCard = badgeCheck.anyBadgeOverlapsHud === false;
    result.assertions.vitrineBadgeTopGte115 = Boolean(
      badgeCheck.vitrineBadge && badgeCheck.vitrineBadge.rect.top >= 115
    );

    const shotPath = path.join(SCREENSHOT_DIR, 'qa_r2_desktop_apertura_badges.png');
    await page.screenshot({ path: shotPath });
    result.screenshots.desktopAperturaBadges = shotPath;
    result.assertions.screenshotCaptured = fs.existsSync(shotPath);
  } finally {
    await context.close();
  }

  return result;
}

async function runCheck2A(browser, sharedErrors) {
  logStep('Check 2A (M-2): PEPS warning toast above sheet + wrong lot counters');
  const context = await browser.newContext({
    viewport: { width: 1344, height: 756 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachListeners(page, 'check2A_peps_warning', sharedErrors);

  const result = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };

  try {
    await startFreshGame(page);
    const order5Setup = await advanceFromAperturaToOrder5(page);
    result.steps.order5Setup = order5Setup;
    result.assertions.order5Active =
      order5Setup.order5?.orderId === 5 && order5Setup.order5?.status === 'activa';

    // Abrir sheet PEPS
    await page.locator('#qa-cold').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#qa-cold').click();
    await page.locator('.poe-sheet [data-rotate="LOTE_C2"]').waitFor({ state: 'visible', timeout: 5000 });
    await waitFrames(page, 2);

    const c2ClickStart = Date.now();
    await page.locator('[data-rotate="LOTE_C2"]').click();

    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-rotate="LOTE_C2"]');
        const toast = document.querySelector('.hud-toast-stack .poe-toast.warn');
        return Boolean(btn && btn.disabled && toast);
      },
      { timeout: 500 }
    );
    const c2ResponseMs = Date.now() - c2ClickStart;
    await waitFrames(page, 1);

    const afterRotateC2 = await page.evaluate(() => {
      const btnC2 = document.querySelector('[data-rotate="LOTE_C2"]');
      const toastStack = document.querySelector('.hud-toast-stack');
      const sheetBackdrop = document.querySelector('.sheet-backdrop');
      const warnToasts = Array.from(
        document.querySelectorAll('.hud-toast-stack .poe-toast.warn')
      ).map((el) => {
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
          opacity: Number(parseFloat(st.opacity).toFixed(3)),
          visible:
            st.display !== 'none' &&
            st.visibility !== 'hidden' &&
            parseFloat(st.opacity) > 0 &&
            r.width > 0 &&
            r.height > 0,
        };
      });

      const toastZRaw = toastStack ? window.getComputedStyle(toastStack).zIndex : null;
      const backdropZRaw = sheetBackdrop ? window.getComputedStyle(sheetBackdrop).zIndex : null;
      const toastZ = toastZRaw !== null ? Number(toastZRaw) : NaN;
      const backdropZ = backdropZRaw !== null ? Number(backdropZRaw) : NaN;

      return {
        c2Text: btnC2 ? (btnC2.textContent || '').replace(/\s+/g, ' ').trim() : null,
        c2Disabled: btnC2 ? btnC2.disabled : false,
        warnToasts,
        toastZRaw,
        backdropZRaw,
        toastZ,
        backdropZ,
        toastAboveSheet: Number.isFinite(toastZ) && Number.isFinite(backdropZ) && toastZ > backdropZ,
      };
    });

    result.steps.afterRotateC2 = { ...afterRotateC2, responseMs: c2ResponseMs };
    result.assertions.c2UpdatedWithin500ms = c2ResponseMs < 500;
    result.assertions.c2ShowsZeroAndRotado = Boolean(
      afterRotateC2.c2Text &&
        afterRotateC2.c2Text.includes('0') &&
        afterRotateC2.c2Text.includes('Rotado')
    );
    result.assertions.c2Disabled = afterRotateC2.c2Disabled === true;
    result.assertions.warnToastVisibleAdvertenciaPeps = afterRotateC2.warnToasts.some(
      (t) => t.visible && t.text.includes('Advertencia PEPS')
    );
    result.assertions.toastZIndexStrictlyAboveSheet = afterRotateC2.toastAboveSheet === true;

    const warningShotPath = path.join(SCREENSHOT_DIR, 'qa_r2_peps_warning.png');
    await page.screenshot({ path: warningShotPath });
    result.screenshots.pepsWarning = warningShotPath;
    result.assertions.pepsWarningScreenshotCaptured = fs.existsSync(warningShotPath);

    // Pulsar [data-extract="LOTE_B"] con LOTE_A aún disponible
    const beforeLoteB = await page.evaluate(() => {
      const btn = document.querySelector('[data-extract="LOTE_B"]');
      const text = btn ? (btn.textContent || '').replace(/\s+/g, ' ').trim() : '';
      const m = text.match(/\((\d+)\)/);
      return { text, count: m ? Number(m[1]) : null };
    });

    await page.locator('[data-extract="LOTE_B"]').click();
    await waitFrames(page, 2);

    const afterExtractB = await page.evaluate(() => {
      const btn = document.querySelector('[data-extract="LOTE_B"]');
      const text = btn ? (btn.textContent || '').replace(/\s+/g, ' ').trim() : '';
      const m = text.match(/\((\d+)\)/);
      const warnToasts = Array.from(
        document.querySelectorAll('.hud-toast-stack .poe-toast.warn')
      ).map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim());
      return {
        text,
        count: m ? Number(m[1]) : null,
        warnToasts,
      };
    });

    result.steps.extractLoteB = { beforeLoteB, afterExtractB };
    result.assertions.loteBDecrementedImmediately =
      beforeLoteB.count !== null &&
      afterExtractB.count !== null &&
      afterExtractB.count === beforeLoteB.count - 1;
    result.assertions.loteBPepsWarnToast = afterExtractB.warnToasts.some(
      (t) => t.includes('Advertencia PEPS') && t.includes('Lote A')
    );
  } finally {
    await context.close();
  }

  return result;
}

async function runChecks2BAnd3And4(browser, sharedErrors) {
  logStep('Checks 2B (M-1), 3 (I-1), 4 (I-2): Clean game flow');
  const context = await browser.newContext({
    viewport: { width: 1344, height: 756 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachListeners(page, 'check2B_3_4_clean_flow', sharedErrors);

  const check2B = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };
  const check3 = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };
  const check4 = {
    viewport: { width: 1344, height: 756, deviceScaleFactor: 1 },
    steps: {},
    assertions: {},
    screenshots: {},
  };

  try {
    // --- Check 2B: Rotación correcta Lote C-1 (M-1) ---
    await startFreshGame(page);
    const order5Setup = await advanceFromAperturaToOrder5(page);
    check2B.steps.order5Setup = order5Setup;
    check2B.assertions.order5Active =
      order5Setup.order5?.orderId === 5 && order5Setup.order5?.status === 'activa';

    await page.locator('#qa-cold').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#qa-cold').click();
    await page.locator('.poe-sheet [data-rotate="LOTE_C1"]').waitFor({ state: 'visible', timeout: 5000 });
    await waitFrames(page, 2);

    const beforeC1 = await page.evaluate(() => {
      const btn = document.querySelector('[data-rotate="LOTE_C1"]');
      const snap = window.__POE_ENGINE__.getSnapshot();
      return {
        text: btn ? (btn.textContent || '').replace(/\s+/g, ' ').trim() : '',
        disabled: btn ? btn.disabled : null,
        elapsedS: snap.elapsedS,
      };
    });

    const c1ClickStart = Date.now();
    await page.locator('[data-rotate="LOTE_C1"]').click();
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-rotate="LOTE_C1"]');
        return Boolean(btn && btn.disabled && (btn.textContent || '').includes('Rotado'));
      },
      { timeout: 500 }
    );
    const c1ResponseMs = Date.now() - c1ClickStart;
    await waitFrames(page, 1);

    const afterC1 = await page.evaluate(() => {
      const btn = document.querySelector('[data-rotate="LOTE_C1"]');
      const sheet = document.querySelector('.poe-sheet');
      const snap = window.__POE_ENGINE__.getSnapshot();
      return {
        text: btn ? (btn.textContent || '').replace(/\s+/g, ' ').trim() : '',
        disabled: btn ? btn.disabled : null,
        sheetText: sheet ? (sheet.textContent || '').replace(/\s+/g, ' ').trim() : '',
        elapsedS: snap.elapsedS,
        pepsRotatedCorrectly: snap.coldStorage.pepsRotatedCorrectly,
      };
    });

    check2B.steps.c1Rotation = { beforeC1, afterC1, responseMs: c1ResponseMs };
    check2B.assertions.c1InitialHasCountGt0NotRotado =
      /\(\d+\)/.test(beforeC1.text) &&
      Number((beforeC1.text.match(/\((\d+)\)/) || [0, 0])[1]) > 0 &&
      !beforeC1.text.includes('Rotado');
    check2B.assertions.c1UpdatedImmediatelyWithoutClockAdvance =
      c1ResponseMs < 500 && afterC1.elapsedS - beforeC1.elapsedS < 0.5;
    check2B.assertions.c1ShowsCheckZeroRotadoAndDisabled =
      afterC1.text.includes('✓') &&
      afterC1.text.includes('0') &&
      afterC1.text.includes('Rotado') &&
      afterC1.disabled === true;
    check2B.assertions.panelShowsRotatedInFridge = afterC1.sheetText.includes(
      'En refrigeración (rotado desde -18 °C)'
    );

    const c1ShotPath = path.join(SCREENSHOT_DIR, 'qa_r2_peps_c1_rotated.png');
    await page.screenshot({ path: c1ShotPath });
    check2B.screenshots.pepsC1Rotated = c1ShotPath;
    check2B.assertions.c1ScreenshotCaptured = fs.existsSync(c1ShotPath);

    // --- Check 3: Comanda #6 tras corte longitudinal en tabla_corte (I-1) ---
    logStep('Check 3 (I-1): Comanda #6 post cut on tabla_corte');
    await page.locator('#sh-close').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });

    const order6Setup = await page.evaluate(() => {
      const engine = window.__POE_ENGINE__;
      const mustOk = (label, res) => {
        if (!res || !res.ok) {
          throw new Error(`[${label}] failed: ${JSON.stringify(res)}`);
        }
        return res.data;
      };

      // Completar Comanda #5 (LOTE_C1 ya fue rotado en 2B)
      const c5a = mustOk('extract c5a', engine.extractFromColdStorage('LOTE_A', 5));
      const c5b = mustOk('extract c5b', engine.extractFromColdStorage('LOTE_A', 5));
      engine.placeOnTray(c5a.id, { x: -0.09, z: 0 });
      engine.placeOnTray(c5b.id, { x: 0.09, z: 0 });
      mustOk(
        'bake c5',
        engine.startBake(
          {
            equipment: 'conveccion',
            params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
          },
          [c5a.id, c5b.id]
        )
      );

      // Interrupción NOM-251 a 173 s (tick 33)
      engine.tick(33);
      engine.scrubHands(50);
      engine.scrubHands(50);

      engine.moveToRestRack(c5a.id);
      engine.moveToRestRack(c5b.id);
      engine.tick(4);
      const r5 = mustOk('serve c5', engine.plateAndServe(5, [c5a.id, c5b.id]));

      // Avanzar 11 s hasta Comanda #6 activa (188 s)
      engine.tick(11);
      window.__POE_DEBUG__.openSheet(null);
      window.__POE_DEBUG__.tickSim(0);

      const snap = engine.getSnapshot();
      const ord6 = snap.orders.find((o) => o.orderId === 6);
      return {
        phase: snap.phase,
        elapsedS: snap.elapsedS,
        order5ServedOk: Boolean(r5),
        order6: ord6,
      };
    });
    check3.steps.order6Setup = order6Setup;
    check3.assertions.order6Active =
      order6Setup.order6?.orderId === 6 && order6Setup.order6?.status === 'activa';

    await waitFrames(page, 2);

    // Extraer 1 pieza fresca de vitrina (#qa-vitrine -> #btn-take-fresh)
    await page.locator('#qa-vitrine').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#qa-vitrine').click();
    await page.locator('#btn-take-fresh').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#btn-take-fresh').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });
    await waitFrames(page, 2);

    // Ejecutar corte longitudinal con cuchillo de sierra (#qa-cut -> #btn-cut-assist)
    await page.locator('#qa-cut').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#qa-cut').click();
    await page.locator('#btn-cut-assist').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#btn-cut-assist').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });
    await waitFrames(page, 2);

    const postCutState = await page.evaluate(() => {
      const snap = window.__POE_ENGINE__.getSnapshot();
      const piece = snap.pieces.find((p) => p.orderId === 6 && p.location !== 'merma') || null;
      const hintEl = document.querySelector('.order-step-hint');
      const bakeBtn = document.querySelector('#qa-bake');
      const fillColdCount = document.querySelectorAll('#qa-fill-cold').length;

      const isVisible = (el) => {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return (
          st.display !== 'none' &&
          st.visibility !== 'hidden' &&
          parseFloat(st.opacity) > 0 &&
          r.width > 0 &&
          r.height > 0
        );
      };

      return {
        piece: piece
          ? {
              id: piece.id,
              location: piece.location,
              cutStyle: piece.cutStyle,
              hasCompletedThermalCycle: piece.hasCompletedThermalCycle,
            }
          : null,
        hintText: hintEl ? (hintEl.textContent || '').replace(/\s+/g, ' ').trim() : '',
        qaBakeVisible: isVisible(bakeBtn),
        qaBakeText: bakeBtn ? (bakeBtn.textContent || '').replace(/\s+/g, ' ').trim() : '',
        qaFillColdCount: fillColdCount,
      };
    });

    check3.steps.postCutState = postCutState;
    check3.assertions.pieceOnTablaCorteLongitudinalUnbaked = Boolean(
      postCutState.piece &&
        postCutState.piece.location === 'tabla_corte' &&
        postCutState.piece.cutStyle === 'cortado_longitudinal' &&
        postCutState.piece.hasCompletedThermalCycle === false
    );
    check3.assertions.hintContainsHorneaSoloPan170And230 =
      postCutState.hintText.includes('Hornea SOLO el pan abierto en Convección') &&
      postCutState.hintText.includes('170 °C') &&
      postCutState.hintText.includes('2:30');
    check3.assertions.hintDoesNotContainRellenoFrio = !postCutState.hintText
      .toLowerCase()
      .includes('relleno frío');
    check3.assertions.qaBakeVisibleWithConveccion =
      postCutState.qaBakeVisible && postCutState.qaBakeText.includes('Convección');
    check3.assertions.qaFillColdCountZero = postCutState.qaFillColdCount === 0;

    const cmd6PostCutShot = path.join(SCREENSHOT_DIR, 'qa_r2_cmd6_post_cut.png');
    await page.screenshot({ path: cmd6PostCutShot });
    check3.screenshots.cmd6PostCut = cmd6PostCutShot;
    check3.assertions.cmd6PostCutCaptured = fs.existsSync(cmd6PostCutShot);

    // Pulsar #qa-bake y verificar sheet de Convección
    await page.locator('#qa-bake').click();
    await page.locator('.poe-sheet #btn-start-conv').waitFor({ state: 'visible', timeout: 5000 });
    await waitFrames(page, 2);

    const convSheetState = await page.evaluate(() => {
      const sheet = document.querySelector('.poe-sheet');
      const tempText = document.querySelector('#ct-val')?.textContent?.trim() || '';
      const durText = document.querySelector('#cd-val')?.textContent?.trim() || '';
      const startBtn = document.querySelector('#btn-start-conv');
      const startBtnText = startBtn
        ? (startBtn.textContent || '').replace(/\s+/g, ' ').trim()
        : '';
      return {
        sheetText: sheet ? (sheet.textContent || '').replace(/\s+/g, ' ').trim() : '',
        tempText,
        durText,
        startBtnText,
        startBtnDisabled: startBtn ? startBtn.disabled : null,
      };
    });

    check3.steps.convSheetState = convSheetState;
    check3.assertions.convSheetShows170C = convSheetState.tempText.includes('170 °C');
    check3.assertions.convSheetShows0230 = convSheetState.durText.includes('02:30');
    check3.assertions.convBtnShows1PiezaNot0 =
      convSheetState.startBtnText.includes('(1 pieza)') &&
      !convSheetState.startBtnText.includes('0 piezas') &&
      convSheetState.startBtnDisabled === false;

    const cmd6ConvShot = path.join(SCREENSHOT_DIR, 'qa_r2_cmd6_convection.png');
    await page.screenshot({ path: cmd6ConvShot });
    check3.screenshots.cmd6Convection = cmd6ConvShot;
    check3.assertions.cmd6ConvectionCaptured = fs.existsSync(cmd6ConvShot);

    // --- Check 4: Completar #6, #7 y Fase 2 hasta resumen, luego #btn-replay ---
    logStep('Check 4 (I-2): Complete game and verify #btn-replay');
    // Iniciar horneado de Comanda #6 desde el sheet abierto
    await page.locator('#btn-start-conv').click();
    await page.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });

    const cierreSetup = await page.evaluate(() => {
      const engine = window.__POE_ENGINE__;
      const mustOk = (label, res) => {
        if (!res || !res.ok) {
          throw new Error(`[${label}] failed: ${JSON.stringify(res)}`);
        }
        return res.data;
      };

      const c6 = engine.getSnapshot().pieces.find((p) => p.orderId === 6);
      if (!c6) throw new Error('Missing piece for order 6');
      engine.tick(10);
      mustOk('addFilling c6', engine.addFilling(c6.id, 'ensalada'));
      const r6 = mustOk('serve c6', engine.plateAndServe(6, [c6.id]));

      // Comanda #7 (llega a 211 s)
      engine.tick(13);
      const c7 = mustOk('extract c7', engine.extractFromVitrine('superior_fresco', 7));
      mustOk('addFilling c7', engine.addFilling(c7.id, 'chocolate'));
      mustOk(
        'bake c7',
        engine.startBake(
          {
            equipment: 'conveccion',
            params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
          },
          [c7.id]
        )
      );
      engine.tick(18);
      mustOk('probe c7', engine.probePiece(c7.id));
      const r7 = mustOk('serve c7', engine.plateAndServe(7, [c7.id]));

      // Fase 2 cierre
      mustOk('waste B', engine.logOperationalWaste('pieza_b', 'Vida útil > 15 min'));
      mustOk('approve A', engine.approveDisplayQuality('pieza_a'));
      window.__POE_DEBUG__.tickSim(12.2);

      const snap = engine.getSnapshot();
      return {
        r6Ok: Boolean(r6),
        r7Ok: Boolean(r7),
        phase: snap.phase,
        score: snap.score,
      };
    });

    check4.steps.cierreSetup = cierreSetup;
    await page.locator('[data-testid="summary-screen"]').waitFor({ state: 'visible', timeout: 10000 });
    await waitFrames(page, 2);

    // Pulsar #btn-replay UNA SOLA VEZ
    await page.locator('#btn-replay').click();
    await page.waitForTimeout(300);

    const summaryCountAfterReplay = await page.locator('[data-testid="summary-screen"]').count();
    const titleOverlayCountAfterReplay = await page.locator('.title-overlay').count();

    const afterReplayBeforeJewel = await page.evaluate(() => {
      const snap = window.__POE_ENGINE__.getSnapshot();
      const sheet = document.querySelector('.poe-sheet');
      const jewelBtn = document.querySelector('[data-jewel="reloj"]');
      return {
        phase: snap.phase,
        elapsedS: snap.elapsedS,
        sheetVisible: Boolean(sheet && sheet.getBoundingClientRect().height > 0),
        jewelBtnPresent: Boolean(jewelBtn),
        relojRemovedBeforeClick: snap.hygiene.jewelryRemoved.reloj,
      };
    });

    // Clic real en [data-jewel="reloj"]
    await page.locator('[data-jewel="reloj"]').click();
    await waitFrames(page, 2);

    const afterJewelClick = await page.evaluate(() => {
      const snap = window.__POE_ENGINE__.getSnapshot();
      return {
        phase: snap.phase,
        elapsedS: snap.elapsedS,
        relojRemovedAfterClick: snap.hygiene.jewelryRemoved.reloj,
      };
    });

    check4.steps.replayCheck = {
      summaryCountAfterReplay,
      titleOverlayCountAfterReplay,
      afterReplayBeforeJewel,
      afterJewelClick,
    };

    check4.assertions.summaryScreenCountZero = summaryCountAfterReplay === 0;
    check4.assertions.titleOverlayCountZero = titleOverlayCountAfterReplay === 0;
    check4.assertions.phaseIsApertura = afterReplayBeforeJewel.phase === 'apertura';
    check4.assertions.elapsedSLt3 = afterReplayBeforeJewel.elapsedS < 3;
    check4.assertions.aperturaSheetVisible = afterReplayBeforeJewel.sheetVisible === true;
    check4.assertions.relojClickableAndRemoved = afterJewelClick.relojRemovedAfterClick === true;

    const afterReplayShot = path.join(SCREENSHOT_DIR, 'qa_r2_after_replay.png');
    await page.screenshot({ path: afterReplayShot });
    check4.screenshots.afterReplay = afterReplayShot;
    check4.assertions.afterReplayCaptured = fs.existsSync(afterReplayShot);
  } finally {
    await context.close();
  }

  return { check2B, check3, check4 };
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

    const check1 = await runCheck1(browser, sharedErrors);
    const check2A = await runCheck2A(browser, sharedErrors);
    const { check2B, check3, check4 } = await runChecks2BAnd3And4(browser, sharedErrors);

    const zeroConsoleErrors = sharedErrors.consoleErrors.length === 0;
    const zeroPageErrors = sharedErrors.pageErrors.length === 0;
    const zeroHttpErrors = sharedErrors.httpErrors.length === 0;

    const allAssertions = {
      ...Object.fromEntries(Object.entries(check1.assertions).map(([k, v]) => [`check1.${k}`, v])),
      ...Object.fromEntries(Object.entries(check2A.assertions).map(([k, v]) => [`check2A.${k}`, v])),
      ...Object.fromEntries(Object.entries(check2B.assertions).map(([k, v]) => [`check2B.${k}`, v])),
      ...Object.fromEntries(Object.entries(check3.assertions).map(([k, v]) => [`check3.${k}`, v])),
      ...Object.fromEntries(Object.entries(check4.assertions).map(([k, v]) => [`check4.${k}`, v])),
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
      screenshots: {
        qa_r2_desktop_apertura_badges: check1.screenshots.desktopAperturaBadges,
        qa_r2_peps_warning: check2A.screenshots.pepsWarning,
        qa_r2_peps_c1_rotated: check2B.screenshots.pepsC1Rotated,
        qa_r2_cmd6_post_cut: check3.screenshots.cmd6PostCut,
        qa_r2_cmd6_convection: check3.screenshots.cmd6Convection,
        qa_r2_after_replay: check4.screenshots.afterReplay,
      },
      checks: {
        check1,
        check2A,
        check2B,
        check3,
        check4,
      },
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
