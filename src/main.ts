import './ui/styles.css';
import { POEEngine } from './core/poeEngine';
import { audioEngine } from './core/audio';
import { getOrderDefinition } from './core/orders';
import { AssetLoader } from './scene/AssetLoader';
import { SceneManager, type RenderMetrics } from './scene/SceneManager';
import { KitchenEnvironment } from './scene/KitchenEnvironment';
import { InteractiveSystem } from './scene/InteractiveSystem';
import { HudController, type ActiveSheet } from './ui/HudController';
import type {
  ColdLotId,
  EquipmentConfig,
  FeedbackMessage,
  FillingVariant,
  JewelryItem,
  POEGameEvent,
  POESnapshot,
  PPEItem,
  ToolMode,
  VitrineTray,
  WasteReason,
} from './types/poe';

declare global {
  interface Window {
    __GAME_METRICS__?: RenderMetrics;
    __POE_ENGINE__?: POEEngine;
    __POE_DEBUG__?: {
      getSnapshot: () => POESnapshot;
      openSheet: (s: ActiveSheet) => void;
      setCameraZone: (z: 'default' | 'cold' | 'counter' | 'ovens' | 'wash' | 'cutting' | 'probe' | 'audit') => void;
      snapCamera: () => void;
      setShowcase: (v: boolean) => void;
      skipTitle: () => void;
      tickSim: (seconds: number) => POESnapshot;
    };
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const sceneManager = new SceneManager(canvas);
  const loader = new AssetLoader();
  const kitchen = new KitchenEnvironment(sceneManager.scene, loader);

  let gameStarted = false;
  let hud!: HudController;

  const createEngine = (): POEEngine =>
    new POEEngine({
      onFeedback: (fb: FeedbackMessage) => {
        hud?.pushFeedback(fb);
        if (fb.severity === 'error') {
          audioEngine.playError(true);
          audioEngine.vibrate([35, 30, 35]);
        } else if (fb.severity === 'warning') {
          audioEngine.playAlertPulse(false);
        } else if (fb.severity === 'success') {
          audioEngine.playSuccess();
        }
      },
      onEvent: (ev: POEGameEvent) => {
        switch (ev.type) {
          case 'bake_completed':
          case 'rack_rest_completed':
            audioEngine.playOvenDing();
            audioEngine.vibrate(15);
            kitchen.triggerSparkleAt('rack');
            break;
          case 'toaster_min3_alert':
          case 'interruption_triggered':
            audioEngine.playAlertPulse(true);
            audioEngine.vibrate([40, 30, 40]);
            break;
          case 'microwave_trap_triggered':
            audioEngine.playMicrowaveSoggy();
            audioEngine.vibrate([80, 40, 80]);
            break;
          case 'order_completed':
            audioEngine.playCrunch(0);
            audioEngine.playSuccess();
            kitchen.triggerCustomerReaction();
            kitchen.triggerSparkleAt('plate');
            break;
          case 'probe_measured': {
            const passed = Boolean(ev.payload?.passed);
            audioEngine.playProbeBeep(passed);
            if (passed) audioEngine.vibrate(15);
            break;
          }
          case 'bare_hand_blocked':
            audioEngine.playError(true);
            break;
          default:
            break;
        }
      },
    });

  let engine = createEngine();
  window.__POE_ENGINE__ = engine;

  await kitchen.init(sceneManager.renderer);

  const getActiveOrderId = (): number | null => {
    const snap = engine.getSnapshot();
    return snap.orders.find((o) => o.status === 'activa')?.orderId ?? null;
  };

  const findNextTrayPlacement = (): { x: number; z: number; rotationY: number } => {
    const snap = engine.getSnapshot();
    const trayPieces = snap.pieces.filter((p) => p.location === 'charola');
    // Slots geométricamente exactos con separación superficie-a-superficie >= 5.0 cm (>= 3 cm POE) y margen borde >= 2 cm
    const presets = [
      { x: -0.105, z: -0.005, rotationY: 0.0 },
      { x: 0.105, z: 0.005, rotationY: 0.0 },
      { x: 0.0, z: -0.075, rotationY: 0.0 },
    ];
    for (const pr of presets) {
      const busy = trayPieces.some(
        (p) => p.trayPosition && Math.hypot(p.trayPosition.x - pr.x, p.trayPosition.z - pr.z) < 0.08
      );
      if (!busy) return pr;
    }
    return { x: 0.0, z: 0.0, rotationY: 0.0 };
  };

  hud = new HudController(hudRoot, sceneManager, kitchen, {
    onStartFromTitle: () => {
      audioEngine.unlock();
      audioEngine.playTap('wood');
      audioEngine.startAmbience();
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      hud.setShowTitle(false);
      hud.openSheet('apertura');
    },
    onRestartGame: () => {
      audioEngine.playTap('wood');
      engine = createEngine();
      window.__POE_ENGINE__ = engine;
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      const freshSnap = engine.getSnapshot();
      kitchen.syncFromSnapshot(freshSnap);
      hud.setShowTitle(false);
      hud.render(freshSnap);
      hud.openSheet('apertura');
    },
    onSelectTool: (mode: ToolMode) => {
      audioEngine.unlock();
      audioEngine.playTap('metal');
      engine.setToolMode(mode);
    },
    onToggleMute: () => audioEngine.toggleMute(),
    onSelectPanZone: (zone) => {
      audioEngine.playTap('wood');
      sceneManager.setZone(zone);
    },
    onRemoveJewelry: (item: JewelryItem) => {
      audioEngine.playTap('metal');
      engine.removeJewelry(item);
    },
    onEquipPPE: (item: PPEItem) => {
      audioEngine.playTap('wood');
      engine.equipPPE(item);
    },
    onConfirmUniform: () => {
      audioEngine.playTap('wood');
      engine.confirmUniformClean();
    },
    onScrubHands: (deltaPct: number) => {
      audioEngine.playWaterWash();
      kitchen.particles.emitSoapBubbles(kitchen.anchors.get('wash') ?? kitchen.trayCenter);
      engine.scrubHands(deltaPct);
    },
    onReleaseWash: () => {
      engine.releaseWash();
    },
    onRemoveDirtyTray: () => {
      audioEngine.playTap('metal');
      engine.removeDirtyTray();
    },
    onApproveSurfaces: () => {
      audioEngine.playTap('metal');
      engine.approveCleanSurfaces('ambas');
    },
    onEquipUtensil: (u) => {
      audioEngine.playTongsClick();
      engine.equipUtensil(u);
    },
    onDiscardGloves: () => {
      audioEngine.playTap('ceramic');
      engine.discardUsedGloves();
    },
    onToggleVitrine: (open) => {
      audioEngine.playTap('wood');
      if (open) engine.openVitrine();
      else engine.closeVitrine();
    },
    onStartShiftManual: () => {
      audioEngine.playOvenDing();
      engine.startShift();
    },
    onExtractVitrine: (tray: VitrineTray) => {
      audioEngine.playTongsClick();
      const orderId = getActiveOrderId();
      const res = engine.extractFromVitrine(tray, orderId);
      if (res.ok && res.data) {
        const slot = findNextTrayPlacement();
        engine.placeOnTray(res.data.id, slot);
        audioEngine.vibrate(15);
      }
    },
    onExtractCold: (lotId: ColdLotId) => {
      audioEngine.playTongsClick();
      const orderId = getActiveOrderId();
      const res = engine.extractFromColdStorage(lotId, orderId);
      if (res.ok && res.data) {
        const slot = findNextTrayPlacement();
        engine.placeOnTray(res.data.id, slot);
        audioEngine.vibrate(15);
      }
      const snap = engine.getSnapshot();
      kitchen.syncFromSnapshot(snap);
      hud.render(snap);
    },
    onRotatePeps: (lotId) => {
      audioEngine.playTap('metal');
      engine.rotateFreezerLotToFridge(lotId);
      const snap = engine.getSnapshot();
      kitchen.syncFromSnapshot(snap);
      hud.render(snap);
    },
    onAutoSpaceTray: () => {
      audioEngine.playTongsClick();
      const snap = engine.getSnapshot();
      const trayPieces = snap.pieces.filter((p) => p.location === 'charola');
      const coords = [
        { x: -0.095, z: -0.055, rotationY: 0 },
        { x: 0.095, z: 0.055, rotationY: 0 },
        { x: -0.095, z: 0.065, rotationY: 0 },
      ];
      trayPieces.forEach((p, idx) => {
        const c = coords[idx % coords.length];
        engine.placeOnTray(p.id, c);
      });
      audioEngine.vibrate(15);
    },
    onSprayActivePiece: () => {
      const snap = engine.getSnapshot();
      const target =
        snap.pieces.find((p) => p.location === 'charola' && p.origin === 'dia_anterior' && !p.hasCompletedThermalCycle) ??
        snap.pieces.find((p) => p.location === 'charola');
      if (!target) return;
      audioEngine.playSpray();
      const pos = kitchen.getPieceWorldPos(target.id) ?? kitchen.trayCenter;
      kitchen.triggerSprayAnimation(pos);
      engine.sprayPiece(target.id);
    },
    onCutActivePiece: (tool, angleDeg) => {
      const snap = engine.getSnapshot();
      const target =
        snap.pieces.find((p) => p.orderId === getActiveOrderId() && p.cutStyle !== 'cortado_longitudinal') ??
        snap.pieces.find((p) => p.location === 'charola' || p.location === 'tabla_corte');
      if (!target) return;
      audioEngine.playSawCut();
      kitchen.triggerCutAnimation();
      engine.cutPiece(target.id, tool, angleDeg);
    },
    onAddFilling: (pieceId, filling: Exclude<FillingVariant, 'ninguno'>) => {
      audioEngine.playTap('ceramic');
      engine.addFilling(pieceId, filling);
    },
    onStartBake: (config: EquipmentConfig, pieceIds: string[]) => {
      audioEngine.playDialTick();
      engine.startBake(config, pieceIds);
    },
    onPullEarly: (pieceId: string) => {
      audioEngine.playTap('metal');
      engine.pullPieceEarly(pieceId);
    },
    onWatchToaster: (slotId?: string) => {
      audioEngine.playTap('metal');
      engine.watchToaster(slotId);
    },
    onMoveToRack: (pieceId: string) => {
      audioEngine.playTongsClick();
      engine.moveToRestRack(pieceId);
    },
    onVerifyRapidWarm: (pieceId: string) => {
      audioEngine.playCrunch(1);
      engine.verifyRapidWarmCenter(pieceId);
    },
    onProbePiece: (pieceId: string) => {
      const res = engine.probePiece(pieceId);
      const pos = kitchen.getPieceWorldPos(pieceId) ?? kitchen.rackCenter;
      if (res.data) {
        kitchen.triggerProbeAnimation(pos, res.data.tempC, res.data.passed);
      }
    },
    onPlateAndServe: (orderId: number, pieceIds: string[]) => {
      engine.plateAndServe(orderId, pieceIds);
    },
    onLogWaste: (pieceIdOrAuditId: string, reason?: WasteReason) => {
      audioEngine.playTap('metal');
      engine.logOperationalWaste(pieceIdOrAuditId, reason);
    },
    onInspectAudit: (auditId) => {
      audioEngine.playCrunch(2);
      engine.inspectAuditPiece(auditId, true);
    },
    onApproveAuditA: () => {
      audioEngine.playCrunch(0);
      engine.approveDisplayQuality('pieza_a');
    },
    onTryReheatAuditB: () => {
      const pB = engine.getSnapshot().pieces.find((p) => p.auditId === 'pieza_b');
      if (pB) {
        engine.startBake(
          { equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 180 } },
          [pB.id]
        );
      }
    },
    onResolveBoxInterruption: () => {
      audioEngine.playTap('wood');
    },
  });

  // Interacción directa táctil en la escena 3D
  new InteractiveSystem(canvas, sceneManager, kitchen, {
    getToolMode: () => engine.getSnapshot().activeToolMode,
    canDragPiece: (pieceId) => {
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.id === pieceId);
      if (!piece) return false;
      return piece.location === 'charola' || piece.location === 'rejilla' || piece.location === 'expositor';
    },
    onTapStation: (stationId) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      audioEngine.unlock();
      const snap = engine.getSnapshot();

      if (snap.phase === 'cierre') {
        hud.openSheet('audit');
        return;
      }

      switch (stationId) {
        case 'wash':
          hud.openSheet('wash');
          break;
        case 'locker':
          hud.openSheet('apertura');
          break;
        case 'dirty_tray':
          audioEngine.playTap('metal');
          engine.removeDirtyTray();
          break;
        case 'clean_tray':
          if (snap.phase === 'apertura') {
            audioEngine.playTap('metal');
            engine.approveCleanSurfaces('charola');
          }
          break;
        case 'vitrine':
          audioEngine.playTap('wood');
          if (snap.phase === 'apertura') {
            engine.closeVitrine();
          } else {
            engine.openVitrine();
            hud.openSheet('vitrine');
          }
          break;
        case 'cold_fridge':
        case 'cold_freezer':
          audioEngine.playTap('metal');
          hud.openSheet('cold');
          break;
        case 'tongs':
          audioEngine.playTongsClick();
          engine.equipUtensil('pinzas');
          engine.setToolMode('pinzas');
          break;
        case 'gloves':
          audioEngine.playTongsClick();
          engine.equipUtensil('guantes');
          break;
        case 'spray': {
          const target = snap.pieces.find((p) => p.location === 'charola' && !p.hasCompletedThermalCycle);
          if (target) {
            audioEngine.playSpray();
            const pos = kitchen.getPieceWorldPos(target.id) ?? kitchen.trayCenter;
            kitchen.triggerSprayAnimation(pos);
            engine.sprayPiece(target.id);
          } else {
            audioEngine.playSpray();
            kitchen.triggerSprayAnimation(kitchen.trayCenter);
          }
          break;
        }
        case 'knife':
        case 'cutting_board': {
          const p = snap.pieces.find((x) => x.location === 'charola' || x.location === 'tabla_corte');
          if (p) hud.openSheet('cut_pad', p.id);
          break;
        }
        case 'cold_bowls': {
          const p = snap.pieces.find((x) => x.orderId === getActiveOrderId() && x.location !== 'merma');
          if (p) hud.openSheet('filling_picker', p.id);
          break;
        }
        case 'probe': {
          const p = snap.pieces.find((x) => x.fillingType === 'fundente' && x.location !== 'horno');
          if (p) hud.openSheet('probe_pad', p.id);
          break;
        }
        case 'rack':
          if (snap.phase === 'apertura') {
            audioEngine.playTap('metal');
            engine.approveCleanSurfaces('rejilla');
          } else {
            const done = snap.pieces.find((x) => x.hasCompletedThermalCycle && !x.restedOnRack && x.location !== 'horno');
            if (done) {
              audioEngine.playTongsClick();
              engine.moveToRestRack(done.id);
            }
          }
          break;
        case 'oven_convection':
          hud.openSheet('oven_convection');
          break;
        case 'oven_rapid':
          hud.openSheet('oven_rapid');
          break;
        case 'oven_toaster': {
          const tSlot = snap.ovenSlots.find(
            (s) => s.equipment === 'tostador' && !s.completed && s.min3AlertTriggered && !s.min3Watched
          );
          if (tSlot) engine.watchToaster(tSlot.id);
          else hud.openSheet('oven_toaster');
          break;
        }
        case 'microwave':
          hud.openSheet('microwave');
          break;
        case 'plate': {
          const ordId = getActiveOrderId();
          if (ordId) {
            const pIds = snap.pieces.filter((p) => p.orderId === ordId && p.location !== 'merma').map((p) => p.id);
            if (pIds.length > 0) engine.plateAndServe(ordId, pIds);
          }
          break;
        }
        case 'waste_bin': {
          const ruined = snap.pieces.find(
            (p) => p.location !== 'merma' && (p.burntTips || p.soggy || p.auditId === 'pieza_b')
          );
          if (ruined) {
            const reason: WasteReason =
              ruined.auditId === 'pieza_b'
                ? 'Vida útil > 15 min'
                : ruined.soggy
                  ? 'Microondas convencional (gomoso)'
                  : 'Puntas quemadas (sin vigilar Min 3)';
            engine.logOperationalWaste(ruined.auditId ?? ruined.id, reason);
          }
          break;
        }
      }
    },
    onTapPiece: (pieceId) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.id === pieceId);
      if (!piece) return;

      if (piece.isPhase2AuditPiece) {
        hud.openSheet('audit');
        return;
      }
      const orderDef = piece.orderId ? getOrderDefinition(piece.orderId) : null;
      if (snap.activeToolMode === 'sonda') {
        if (orderDef?.requiresColdCut && piece.cutStyle !== 'cortado_longitudinal') {
          hud.openSheet('cut_pad', piece.id);
        } else if (orderDef?.requiresProbe65C) {
          hud.openSheet('probe_pad', piece.id);
        }
        return;
      }
      if (orderDef?.requiresRapidWarmCheck && piece.hasCompletedThermalCycle && !piece.rapidWarmCenterChecked) {
        audioEngine.playCrunch(1);
        engine.verifyRapidWarmCenter(piece.id);
        return;
      }
      if (piece.hasCompletedThermalCycle) {
        audioEngine.playCrunch(0);
      }
    },
    onDropPieceOnTray: (pieceId, localX, localZ) => {
      audioEngine.playTap('ceramic');
      engine.placeOnTray(pieceId, { x: localX, z: localZ, rotationY: 0.1 });
      audioEngine.vibrate(15);
    },
    onDropPieceOnStation: (pieceId, stationId) => {
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.id === pieceId);
      if (!piece) return;
      if (stationId === 'rack') {
        audioEngine.playTongsClick();
        engine.moveToRestRack(pieceId);
      } else if (stationId === 'waste_bin') {
        const reason: WasteReason | undefined =
          piece.auditId === 'pieza_b'
            ? 'Vida útil > 15 min'
            : piece.soggy
              ? 'Microondas convencional (gomoso)'
              : piece.burntTips
                ? 'Puntas quemadas (sin vigilar Min 3)'
                : undefined;
        engine.logOperationalWaste(piece.auditId ?? piece.id, reason);
      } else if (stationId === 'plate' && piece.orderId) {
        const allIds = snap.pieces.filter((p) => p.orderId === piece.orderId && p.location !== 'merma').map((p) => p.id);
        engine.plateAndServe(piece.orderId, allIds);
      } else if (
        stationId === 'oven_convection' ||
        stationId === 'oven_rapid' ||
        stationId === 'oven_toaster' ||
        stationId === 'microwave'
      ) {
        if (piece.auditId === 'pieza_b') {
          engine.startBake(
            { equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 180 } },
            [piece.id]
          );
        } else {
          hud.openSheet(stationId as ActiveSheet, piece.id);
        }
      }
    },
    onSwipeCutPiece: (pieceId, angleDeg) => {
      audioEngine.playSawCut();
      kitchen.triggerCutAnimation();
      engine.cutPiece(pieceId, 'cuchillo_sierra', angleDeg);
    },
  });

  // API de depuración/QA para pruebas automatizadas Dream Loop y A4 Tester
  window.__POE_DEBUG__ = {
    getSnapshot: () => engine.getSnapshot(),
    openSheet: (s) => hud.openSheet(s),
    setCameraZone: (z) => sceneManager.setZone(z),
    snapCamera: () => sceneManager.snapCameraImmediate(),
    setShowcase: (v) => kitchen.setShowcaseMode(v),
    skipTitle: () => {
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      hud.setShowTitle(false);
    },
    tickSim: (seconds: number) => {
      let rem = seconds;
      let snap = engine.getSnapshot();
      while (rem > 0) {
        const step = Math.min(0.25, rem);
        snap = engine.tick(step);
        rem -= step;
      }
      kitchen.syncFromSnapshot(snap);
      hud.render(snap);
      return snap;
    },
  };

  window.addEventListener('resize', () => {
    sceneManager.resize(window.innerWidth, window.innerHeight);
  });

  // Bucle principal 60 FPS
  let lastTs = performance.now();
  const loop = (now: number): void => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    const snap = gameStarted ? engine.tick(dt) : engine.getSnapshot();
    kitchen.syncFromSnapshot(snap);
    kitchen.update(dt, snap);
    hud.render(snap);
    window.__GAME_METRICS__ = sceneManager.updateAndRender(dt);
  };

  // Primer sincronizado limpio antes de arrancar rAF
  const initSnap = engine.getSnapshot();
  kitchen.syncFromSnapshot(initSnap);
  hud.render(initSnap);
  requestAnimationFrame(loop);
}

bootstrap().catch((err) => {
  console.error('[La Barra Dorada] Error fatal de arranque:', err);
});
