import * as THREE from 'three';
import type {
  ColdLotId,
  CroissantPiece,
  EquipmentConfig,
  FeedbackMessage,
  FillingVariant,
  JewelryItem,
  POESnapshot,
  PPEItem,
  ToolMode,
  VentilationLevel,
  VitrineTray,
  WasteReason,
} from '../types/poe';
import { ORDER_DEFINITIONS, getOrderDefinition } from '../core/orders';
import { PHASE_TIMINGS } from '../types/poe';
import type { CameraZone, SceneManager } from '../scene/SceneManager';
import type { KitchenEnvironment } from '../scene/KitchenEnvironment';

export type ActiveSheet =
  | null
  | 'apertura'
  | 'wash'
  | 'vitrine'
  | 'cold'
  | 'oven_convection'
  | 'oven_rapid'
  | 'oven_toaster'
  | 'microwave'
  | 'cut_pad'
  | 'filling_picker'
  | 'probe_pad'
  | 'audit'
  | 'interruption';

export interface HudActions {
  onStartFromTitle: () => void;
  onRestartGame: () => void;
  onSelectTool: (mode: ToolMode) => void;
  onToggleMute: () => boolean;
  onSelectPanZone: (zone: 'cold' | 'counter' | 'ovens') => void;
  onRemoveJewelry: (item: JewelryItem) => void;
  onEquipPPE: (item: PPEItem) => void;
  onConfirmUniform: () => void;
  onScrubHands: (deltaPct: number) => void;
  onReleaseWash: () => void;
  onRemoveDirtyTray: () => void;
  onApproveSurfaces: () => void;
  onEquipUtensil: (u: 'pinzas' | 'guantes') => void;
  onDiscardGloves: () => void;
  onToggleVitrine: (open: boolean) => void;
  onStartShiftManual: () => void;
  onExtractVitrine: (tray: VitrineTray) => void;
  onExtractCold: (lotId: ColdLotId) => void;
  onRotatePeps: (lotId: 'LOTE_C1' | 'LOTE_C2') => void;
  onAutoSpaceTray: () => void;
  onSprayActivePiece: () => void;
  onCutActivePiece: (tool: 'cuchillo_sierra' | 'otro', angleDeg: number) => void;
  onAddFilling: (pieceId: string, filling: Exclude<FillingVariant, 'ninguno'>) => void;
  onStartBake: (config: EquipmentConfig, pieceIds: string[]) => void;
  onPullEarly: (pieceId: string) => void;
  onWatchToaster: (slotId?: string) => void;
  onMoveToRack: (pieceId: string) => void;
  onVerifyRapidWarm: (pieceId: string) => void;
  onProbePiece: (pieceId: string) => void;
  onPlateAndServe: (orderId: number, pieceIds: string[]) => void;
  onLogWaste: (pieceIdOrAuditId: string, reason?: WasteReason) => void;
  onInspectAudit: (auditId: 'pieza_a' | 'pieza_b') => void;
  onApproveAuditA: () => void;
  onTryReheatAuditB: () => void;
  onResolveBoxInterruption: () => void;
}

const CROISSANT_SVG = `<svg class="hud-croissant-icon" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <path d="M12 42C8 34 11 22 21 16C31 10 44 12 52 21C58 28 57 39 50 45C45 49 38 48 34 45C29 48 16 49 12 42Z" fill="#E3973B" stroke="#7A4415" stroke-width="3" stroke-linejoin="round"/>
  <path d="M22 16C20 26 21 37 25 46M33 13C32 24 32 36 33 45M44 16C45 25 43 36 39 45" stroke="#8C4C16" stroke-width="2.8" stroke-linecap="round"/>
  <path d="M18 25C22 22 26 21 29 22M35 20C39 20 43 22 46 25" stroke="#F9D98C" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;

const STAR_SVG = `<svg class="hud-bar-star" viewBox="0 0 24 24" fill="#F8C84A" stroke="#9A5B14" stroke-width="1.6" aria-hidden="true">
  <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z"/>
</svg>`;

const HAND_TAP_SVG = `<svg viewBox="0 0 32 32" fill="none" stroke="#4D2E18" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="15" cy="7" r="4" stroke="#C98A4B" stroke-width="1.6"/>
  <path d="M15 9V18M15 14C17.5 13.5 19 14.5 19.5 16.5C21.5 16 23 17.5 23 19.5V23C23 26.5 20 29 16 29C12 29 9.5 26 9.5 22V17.5C9.5 16 10.8 15 12 15.5V9.5C12 8 13 7 14.2 7C15.2 7 15 8 15 9Z" fill="#F8D8B2"/>
</svg>`;

const HAND_PINCH_SVG = `<svg viewBox="0 0 32 32" fill="none" stroke="#4D2E18" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M9 12L14 7M9 12L11 16" stroke="#C98A4B" stroke-width="1.6"/>
  <path d="M14 14L17 8C17.7 6.8 19.5 7.4 19.3 8.8L18.2 15C20.2 14.5 22 15.8 22 17.8V22.5C22 26 19.5 29 15.5 29C12 29 9.5 26.5 9.5 23L10 18.5L14 14Z" fill="#F8D8B2"/>
</svg>`;

const HAND_SWIPE_SVG = `<svg viewBox="0 0 32 32" fill="none" stroke="#4D2E18" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M6 7H26M9 4.5L6 7L9 9.5M23 4.5L26 7L23 9.5" stroke="#C98A4B" stroke-width="1.8"/>
  <path d="M15 11V18M15 15C17.5 14.5 19.5 15.8 19.8 17.5C21.5 17.5 22.8 18.8 22.8 20.5V23.5C22.8 26.8 20 29 16 29C12.2 29 10 26.5 10 23V18.5C10 17 11.2 16 12.5 16.5V11.5C12.5 10.2 13.5 9.5 14.5 9.5C15.5 9.5 15 10.2 15 11Z" fill="#F8D8B2"/>
</svg>`;

function formatClock(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;
  private readonly sceneManager: SceneManager;
  private readonly kitchen: KitchenEnvironment;

  private showTitle = true;
  private activeSheet: ActiveSheet = null;
  private muted = false;
  private activePanZone: 'cold' | 'counter' | 'ovens' = 'counter';
  private selectedPieceId: string | null = null;
  private interruptionAck = false;

  // Estados de diales de hornos
  private convTemp = 170;
  private convVent: VentilationLevel = 'media_baja';
  private convDurS = 210; // 3:30
  private rapidPreset = true;
  private rapidTemp = 180;
  private rapidMw = 20;
  private rapidAir = 60;
  private rapidDurS = 40;
  private toasterTemp = 160;
  private toasterDurS = 210;
  private probeHoldProgress = 0;
  private probeHolding = false;
  private washScrubbing = false;
  private lastSheetHash = '';
  private selectedAuditWasteReason: WasteReason | null = null;

  // Contenedores DOM persistentes
  private topHudEl!: HTMLDivElement;
  private toastStackEl!: HTMLDivElement;
  private worldBadgesEl!: HTMLDivElement;
  private bottomHudEl!: HTMLDivElement;
  private sheetMountEl!: HTMLDivElement;
  private titleMountEl!: HTMLDivElement;

  private lastSnapshot: POESnapshot | null = null;
  private lastUiHash = '';
  private toasts: Array<{ id: string; severity: FeedbackMessage['severity']; text: string; expiresAt: number }> = [];
  private toastEls = new Map<string, HTMLDivElement>();
  private toastSeq = 0;
  private worldBadgeEls = new Map<string, { el: HTMLButtonElement; onClick: () => void }>();
  private projVec = new THREE.Vector3();

  constructor(
    root: HTMLElement,
    sceneManager: SceneManager,
    kitchen: KitchenEnvironment,
    actions: HudActions
  ) {
    this.root = root;
    this.sceneManager = sceneManager;
    this.kitchen = kitchen;
    this.actions = actions;
    this.mountBaseDom();
  }

  private mountBaseDom(): void {
    this.root.innerHTML = '';

    this.worldBadgesEl = document.createElement('div');
    this.worldBadgesEl.className = 'world-badges-layer';

    this.topHudEl = document.createElement('div');
    this.topHudEl.className = 'hud-top';

    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'hud-toast-stack';

    this.bottomHudEl = document.createElement('div');
    this.bottomHudEl.className = 'hud-bottom';

    this.sheetMountEl = document.createElement('div');
    this.titleMountEl = document.createElement('div');

    this.root.append(
      this.worldBadgesEl,
      this.topHudEl,
      this.toastStackEl,
      this.bottomHudEl,
      this.sheetMountEl,
      this.titleMountEl
    );

    this.renderTitleOverlay();
  }

  setShowTitle(show: boolean): void {
    this.showTitle = show;
    this.renderTitleOverlay();
    this.lastUiHash = '';
    if (this.lastSnapshot) this.render(this.lastSnapshot);
  }

  isTitleVisible(): boolean {
    return this.showTitle;
  }

  openSheet(sheet: ActiveSheet, pieceId?: string | null): void {
    this.activeSheet = sheet;
    this.lastSheetHash = '';
    this.washScrubbing = false;
    if (pieceId !== undefined) this.selectedPieceId = pieceId;
    this.probeHoldProgress = 0;
    this.probeHolding = false;

    // Auto-preseleccionar valores sensatos de horno según la comanda activa (sin quitar libertad al jugador)
    if (sheet === 'oven_convection' && this.lastSnapshot) {
      const activeOrder = this.getPriorityActiveOrder(this.lastSnapshot);
      if (activeOrder?.id === 5) {
        this.convTemp = 170;
        this.convVent = 'media_baja';
        this.convDurS = 330; // 5:30 refrigerado
      } else if (activeOrder?.id === 6) {
        this.convTemp = 170;
        this.convVent = 'media_baja';
        this.convDurS = 150; // 2:30 solo pan
      } else if (activeOrder?.id === 7) {
        this.convTemp = 165;
        this.convVent = 'media_baja';
        this.convDurS = 270; // 4:30 fundente
      } else {
        this.convTemp = 170;
        this.convVent = 'media_baja';
        this.convDurS = 210; // 3:30 temp ambiente
      }
    }

    // Zoom contextual suave hacia la estación correspondiente (GDD 6.2)
    const zoneMap: Record<NonNullable<ActiveSheet>, CameraZone> = {
      apertura: 'default',
      wash: 'wash',
      vitrine: 'cold',
      cold: 'cold',
      oven_convection: 'ovens',
      oven_rapid: 'ovens',
      oven_toaster: 'ovens',
      microwave: 'ovens',
      cut_pad: 'cutting',
      filling_picker: 'counter',
      probe_pad: 'probe',
      audit: 'audit',
      interruption: 'wash',
    };
    this.sceneManager.setZone(sheet ? zoneMap[sheet] : 'default');

    this.renderSheet();
  }

  getActiveSheet(): ActiveSheet {
    return this.activeSheet;
  }

  pushFeedback(fb: FeedbackMessage): void {
    const now = performance.now();
    this.toasts = this.toasts.filter((t) => t.expiresAt > now).slice(-2);
    this.toasts.push({
      id: `${fb.id}_${++this.toastSeq}`,
      severity: fb.severity,
      text: fb.message,
      expiresAt: now + (fb.severity === 'error' ? 5200 : 3800),
    });
    this.renderToasts();
  }

  private renderToasts(): void {
    const now = performance.now();
    this.toasts = this.toasts.filter((t) => t.expiresAt > now);
    const activeIds = new Set<string>();
    for (const t of this.toasts) {
      activeIds.add(t.id);
      if (!this.toastEls.has(t.id)) {
        const div = document.createElement('div');
        const cls =
          t.severity === 'success'
            ? 'ok'
            : t.severity === 'warning'
              ? 'warn'
              : t.severity === 'error'
                ? 'danger'
                : '';
        const icon =
          t.severity === 'success' ? '✓' : t.severity === 'warning' ? '⚠' : t.severity === 'error' ? '⊘' : 'ℹ';
        div.className = `poe-toast ${cls}`;
        div.textContent = `${icon} ${t.text}`;
        this.toastStackEl.appendChild(div);
        this.toastEls.set(t.id, div);
      }
    }
    for (const [id, el] of this.toastEls) {
      if (!activeIds.has(id)) {
        el.remove();
        this.toastEls.delete(id);
      }
    }
  }

  private renderTitleOverlay(): void {
    this.titleMountEl.innerHTML = '';
    if (!this.showTitle) return;

    const wrap = document.createElement('div');
    wrap.className = 'title-overlay';
    wrap.innerHTML = `
      <div class="title-card">
        <div class="title-kicker">POE · NOM-251-SSA1 · Turno 05:00</div>
        <h1 class="title-main">Turno de Mañana:<br/>La Barra Dorada</h1>
        <p class="title-desc">
          Prepara la estación higiénica, gestiona vitrina seca y cadena de frío PEPS,
          domina los 3 hornos autorizados y despacha 7 comandas perfectas sin caer en el microondas.
        </p>
        <div class="title-pillars">
          <div class="pillar-box">🧼 Apertura<br/>NOM-251</div>
          <div class="pillar-box">🥐 7 Comandas<br/>3 Hornos</div>
          <div class="pillar-box">📋 Calidad y<br/>Merma &gt;15m</div>
        </div>
        <button class="btn-poe primary" id="btn-start-game" style="width:100%;min-height:56px;font-size:16.5px;">
          Comenzar Turno Matinal
        </button>
      </div>
    `;
    this.titleMountEl.appendChild(wrap);
    wrap.querySelector('#btn-start-game')?.addEventListener('click', () => {
      this.actions.onStartFromTitle();
    });
  }

  private getPriorityActiveOrder(snap: POESnapshot) {
    const active = snap.orders.find((o) => o.status === 'activa');
    return active ? getOrderDefinition(active.orderId) : null;
  }

  private computeStepHint(snap: POESnapshot): string {
    if (snap.phase === 'apertura') {
      if (!snap.hygiene.aperturaCompleted) {
        return 'Completa la apertura NOM-251: retira joyas, equipa EPP, lava hasta antebrazos, retira charola sucia, toma pinzas y cierra vitrina.';
      }
      return 'Estación NOM-251 lista. Pulsa «Iniciar Servicio» cuando esté disponible.';
    }
    if (snap.phase === 'cierre') {
      if (!snap.audit.piezaAApproved) {
        return 'Fase 2 Cierre: inspecciona Pieza A (4 min, dorado brillante) y apruébala.';
      }
      if (!snap.audit.piezaBWasteLogged) {
        return 'Audita Pieza B (18 min > 15 min): rechaza el doble recalentado y regístrala en Merma Operativa.';
      }
      return 'Auditoría de cierre completada.';
    }
    if (snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved) {
      return '⚠ INTERRUPCIÓN NOM-251: atiende caja y repite lavado clínico hasta antebrazos antes de tocar pan o utensilios.';
    }

    const order = this.getPriorityActiveOrder(snap);
    if (!order) return 'Prepara la encimera para la siguiente comanda matinal.';

    const pieces = snap.pieces.filter((p) => p.orderId === order.id && p.location !== 'merma');
    const inOven = pieces.some((p) => p.location === 'horno');
    const onRack = pieces.some((p) => p.location === 'rejilla');
    const onTray = pieces.filter((p) => p.location === 'charola');
    const readyToBakePieces = pieces.filter((p) => p.location === 'charola' || p.location === 'tabla_corte');

    if (order.id === 5 && !snap.coldStorage.pepsRotatedCorrectly && pieces.length === 0) {
      return 'Cámara fría PEPS: extrae 2 de Lote A (07:00, 0–4 °C) y rota Lote C-1 (-18 °C) a refrigeración.';
    }
    if (pieces.length < order.quantity) {
      if (order.origin === 'refrigerado') return `Abre Cámara Fría (2 °C) y extrae Lote A PEPS (${pieces.length}/${order.quantity}).`;
      if (order.origin === 'dia_anterior') return `Abre Vitrina Seca y toma pan del «Día anterior» (${pieces.length}/${order.quantity}).`;
      return `Abre Vitrina Seca y extrae «Fresco del día» con pinzas (${pieces.length}/${order.quantity}).`;
    }
    if (order.requiresColdCut && pieces.some((p) => p.cutStyle !== 'cortado_longitudinal')) {
      return 'Selecciona Sonda/Cortar y realiza corte longitudinal con cuchillo de sierra (NO metas relleno frío al horno).';
    }
    if (order.allowedFillingType === 'fundente' && pieces.some((p) => p.fillingVariant === 'ninguno')) {
      return 'Agrega relleno fundente (queso gratinar, chocolate o almendra) antes de hornear a 165 °C por 4–5 min.';
    }
    if (order.requiresAtomizer && pieces.some((p) => p.atomizerSprays === 0 && !p.hasCompletedThermalCycle)) {
      return 'Toca el Atomizador para pulverizar agua purificada (1–2 toques) sobre el pan del día anterior.';
    }
    if (readyToBakePieces.length > 0 && !pieces.every((p) => p.hasCompletedThermalCycle)) {
      if (onTray.length > 0 && !snap.traySpacing.valid) {
        return '⚠ Ajusta las piezas en la charola: deja >= 3 cm superficie-a-superficie (halo verde).';
      }
      if (order.recommendedEquipment === 'horno_rapido') return 'Toca el Horno Rápido (180 °C, 20% MW, 60% aire, 40 s). ¡Ignora el microondas!';
      if (order.recommendedEquipment === 'tostador') return 'Toca el Horno Tostador (160 °C, 3:30) y vigila al Min 3.';
      if (order.id === 6) return 'Hornea SOLO el pan abierto en Convección (170 °C, media-baja, 2:30).';
      if (order.id === 7) return 'Hornea en Convección a 165 °C, vent. media-baja, 4:30.';
      if (order.id === 5) return 'Hornea piezas refrigeradas en Convección a 170 °C, media-baja, 5:30.';
      return 'Hornea en Convección (165–175 °C, vent. media-baja, 3:30).';
    }
    if (inOven) {
      const toastSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && s.min3AlertTriggered && !s.min3Watched);
      if (toastSlot) return '⚠ ¡MINUTO 3 EN TOSTADOR! Pulsa «Vigilar puntas» ahora para evitar quemado.';
      return 'Horneando... verifica el reloj diegético en el panel del horno.';
    }
    if (order.requiresRackRest && pieces.some((p) => p.hasCompletedThermalCycle && p.location !== 'rejilla' && !p.restedOnRack)) {
      return 'Pasa las piezas horneadas a la Rejilla Metálica para el reposo obligatorio de 1 min.';
    }
    if (onRack && pieces.some((p) => !p.restedOnRack)) {
      return 'Reposando 1 min en rejilla metálica para estabilizar vapor y recuperar crocancia...';
    }
    if (order.requiresRapidWarmCheck && pieces.some((p) => p.hasCompletedThermalCycle && !p.rapidWarmCenterChecked)) {
      return 'Verifica el centro tibio sin ablandar la corteza exterior antes de emplatar.';
    }
    if (order.allowedFillingType === 'frio' && pieces.some((p) => p.hasCompletedThermalCycle && !p.coldFillingAdded)) {
      return 'Agrega el relleno frío (jamón/queso o ensalada de 0–4 °C) justo antes de emplatar.';
    }
    if (order.requiresProbe65C && pieces.some((p) => !p.probeMeasured || p.internalTempC < 65)) {
      return 'Usa la Sonda Digital para verificar núcleo interno >= 65 °C.';
    }
    return '¡Calidad verificada! Toca el plato o pulsa «Emplatar y Servir».';
  }

  render(snap: POESnapshot): void {
    this.lastSnapshot = snap;
    this.renderToasts();
    this.updateWorldBadges(snap);

    // Disparar modal automático al entrar en resumen o al dispararse la interrupción NOM-251
    if (snap.phase === 'resumen' && this.activeSheet !== null) {
      this.activeSheet = null;
      this.sheetMountEl.innerHTML = '';
    }
    if (
      snap.hygiene.interruptionTriggered &&
      !snap.hygiene.interruptionResolved &&
      !this.interruptionAck &&
      this.activeSheet !== 'interruption' &&
      this.activeSheet !== 'wash'
    ) {
      this.openSheet('interruption');
    }
    if (snap.hygiene.interruptionResolved) {
      this.interruptionAck = false;
    }

    const completedCount = snap.orders.filter((o) => o.status === 'completada').length;
    const activeOrder = this.getPriorityActiveOrder(snap);
    const remainingS = Math.max(0, PHASE_TIMINGS.TOTAL_TARGET_DURATION_S - snap.elapsedS);

    const uiHash = JSON.stringify({
      t: this.showTitle,
      p: snap.phase,
      c: completedCount,
      clk: Math.ceil(remainingS),
      ov: snap.overtimeActive,
      tm: snap.activeToolMode,
      hc: snap.hygiene.hygieneClean,
      ut: snap.hygiene.utensilEquipped,
      int: snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved,
      ord: activeOrder?.id ?? 0,
      hint: this.computeStepHint(snap),
      q: snap.orders.filter((o) => o.status === 'activa').map((o) => o.orderId),
      sc: snap.score.total,
      m: this.muted,
      pan: this.activePanZone,
      canStart: snap.canStartShiftManually,
      piecesSig: snap.pieces
        .map(
          (x) =>
            `${x.id}:${x.location}:${x.cutStyle}:${x.atomizerSprays}:${x.restedOnRack}:${x.probeMeasured}:${x.coldFillingAdded}:${x.rapidWarmCenterChecked}:${x.fillingVariant}:${x.qualityState}`
        )
        .join('|'),
      slotsSig: snap.ovenSlots.map((s) => `${s.id}:${s.completed}:${s.min3AlertTriggered}:${s.min3Watched}`).join('|'),
      coldSig: Object.values(snap.coldStorage.lots)
        .map((l) => `${l.id}:${l.zone}:${l.count}`)
        .join('|') + `:${snap.coldStorage.pepsRotatedCorrectly}:${snap.coldStorage.pepsErrors}`,
      vitSig: `${snap.vitrine.isOpen}:${snap.vitrine.stock.fresco}:${snap.vitrine.stock.dia_anterior}`,
      audit: `${snap.audit.piezaAApproved}:${snap.audit.piezaBWasteLogged}`,
      sheet: this.activeSheet,
    });

    if (uiHash === this.lastUiHash) return;
    this.lastUiHash = uiHash;

    this.renderTopHud(snap, completedCount, remainingS);
    this.renderBottomHud(snap, activeOrder?.id ?? null);
    if (snap.phase === 'resumen') {
      this.renderSummaryOverlay(snap);
    } else {
      if (!this.showTitle && this.titleMountEl.childElementCount > 0) {
        this.titleMountEl.innerHTML = '';
      }
      if (this.activeSheet) {
        // Nunca destruir el DOM del sheet interactivo mientras el usuario frota el lavabo o sostiene la sonda!
        const busyGesture =
          (this.activeSheet === 'wash' && this.washScrubbing) ||
          (this.activeSheet === 'probe_pad' && this.probeHolding);
        const sheetHash = JSON.stringify({
          sh: this.activeSheet,
          h: snap.hygiene,
          v: snap.vitrine.isOpen,
          vs: snap.vitrine.stock,
          cs: snap.coldStorage.lots,
          peps: `${snap.coldStorage.pepsRotatedCorrectly}:${snap.coldStorage.pepsErrors}`,
          sp: snap.traySpacing.valid,
          ov: snap.ovenSlots.map((s) => `${s.id}:${s.completed}:${s.min3AlertTriggered}:${s.min3Watched}`),
          au: snap.audit,
          canStart: snap.canStartShiftManually,
        });
        if (!busyGesture && sheetHash !== this.lastSheetHash) {
          this.lastSheetHash = sheetHash;
          this.renderSheet();
        }
      }
    }
  }

  private renderTopHud(snap: POESnapshot, completedCount: number, remainingS: number): void {
    const phaseLabel =
      snap.phase === 'apertura'
        ? 'Apertura'
        : snap.phase === 'servicio'
          ? snap.overtimeActive
            ? 'Prórroga'
            : 'Servicio'
          : snap.phase === 'cierre'
            ? 'Cierre'
            : 'Resumen';

    const pct = Math.min(100, Math.round((completedCount / 7) * 100));
    const starLeft = Math.max(12, Math.min(92, pct > 0 ? pct : 14));

    const hygieneStatus =
      snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved
        ? `<span class="status-pill danger">⚠ Re-lavar NOM-251</span>`
        : snap.hygiene.hygieneClean
          ? `<span class="status-pill ok">✓ NOM-251 · ${snap.hygiene.utensilEquipped === 'guantes' ? 'Guantes' : snap.hygiene.utensilEquipped === 'pinzas' ? 'Pinzas' : 'Sin utensilio'}</span>`
          : `<span class="status-pill warn">🧼 Pendiente NOM-251</span>`;

    this.topHudEl.innerHTML = `
      <div class="hud-card hud-progress-card" data-testid="hud-progress">
        <div class="hud-progress-row">
          ${CROISSANT_SVG}
          <div class="hud-progress-titles">
            <div class="hud-progress-label">
              <span>Comandas</span>
              <span class="hud-phase-chip">${phaseLabel}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span class="hud-progress-count" data-testid="order-counter">${completedCount} / 7</span>
              <span class="hud-clock-badge mono ${remainingS <= 45 || snap.overtimeActive ? 'urgent' : ''}" data-testid="shift-clock">
                ${snap.overtimeActive ? `+${formatClock(snap.overtimeElapsedS)}` : formatClock(remainingS)}
              </span>
            </div>
          </div>
        </div>
        <div class="hud-bar-track">
          <div class="hud-bar-fill" style="width:${Math.max(8, pct)}%;"></div>
          <div style="position:absolute;left:${starLeft}%;top:50%;">${STAR_SVG}</div>
        </div>
        <div class="hud-hygiene-strip">
          ${hygieneStatus}
          <span class="mono hud-points-val" style="font-size:12px;color:#6e503b;">${snap.score.total} pts</span>
        </div>
      </div>

      <div class="hud-right-wrap">
        <div class="hud-card hud-tools-card" role="group" aria-label="Modo táctil">
          <button class="tool-btn ${snap.activeToolMode === 'tocar' ? 'active' : ''}" data-tool="tocar" aria-label="Tocar">
            ${HAND_TAP_SVG}
            <span>Tocar</span>
          </button>
          <button class="tool-btn ${snap.activeToolMode === 'pinzas' ? 'active' : ''}" data-tool="pinzas" aria-label="Pinzas">
            ${HAND_PINCH_SVG}
            <span>Pinzas</span>
          </button>
          <button class="tool-btn ${snap.activeToolMode === 'sonda' ? 'active' : ''}" data-tool="sonda" aria-label="Sonda y cortar">
            ${HAND_SWIPE_SVG}
            <span>Sonda</span>
          </button>
        </div>
        <button class="icon-round-btn" id="btn-mute" aria-label="${this.muted ? 'Activar sonido' : 'Silenciar sonido'}" title="Sonido">
          ${this.muted ? '🔇' : '🔊'}
        </button>
      </div>
    `;

    this.topHudEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.tool as ToolMode;
        this.actions.onSelectTool(mode);
      });
    });

    this.topHudEl.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.muted = this.actions.onToggleMute();
      this.lastUiHash = '';
      if (this.lastSnapshot) this.render(this.lastSnapshot);
    });
  }

  private renderBottomHud(snap: POESnapshot, activeOrderId: number | null): void {
    if (this.showTitle || snap.phase === 'resumen') {
      this.bottomHudEl.innerHTML = '';
      return;
    }

    const activeDef = activeOrderId ? getOrderDefinition(activeOrderId) : null;
    const queued = snap.orders
      .filter((o) => o.status === 'activa' && o.orderId !== activeOrderId)
      .slice(0, 2)
      .map((o) => getOrderDefinition(o.orderId));

    const hint = this.computeStepHint(snap);
    const quickButtons: Array<{ id: string; label: string; cls: string; onClick: () => void }> = [];

    if (snap.phase === 'apertura') {
      quickButtons.push({
        id: 'qa-apertura',
        label: '📋 Checklist NOM-251',
        cls: 'primary',
        onClick: () => this.openSheet('apertura'),
      });
      if (snap.canStartShiftManually) {
        quickButtons.push({
          id: 'qa-start-shift',
          label: '▶ Iniciar Servicio',
          cls: 'ok',
          onClick: () => this.actions.onStartShiftManual(),
        });
      }
    } else if (snap.phase === 'cierre') {
      quickButtons.push({
        id: 'qa-audit',
        label: '📋 Auditar Piezas y Merma',
        cls: 'primary',
        onClick: () => this.openSheet('audit'),
      });
    } else {
      // Fase 1: acciones rápidas contextuales 100% táctiles
      if (snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved) {
        quickButtons.push({
          id: 'qa-relavar',
          label: '🧼 Re-lavado NOM-251',
          cls: 'danger',
          onClick: () => this.openSheet('wash'),
        });
      } else {
        const toastAlert = snap.ovenSlots.find(
          (s) => s.equipment === 'tostador' && !s.completed && s.min3AlertTriggered && !s.min3Watched
        );
        if (toastAlert) {
          quickButtons.push({
            id: 'qa-watch-min3',
            label: '⚠ Vigilar Min 3',
            cls: 'warn',
            onClick: () => this.actions.onWatchToaster(toastAlert.id),
          });
        }

        if (activeDef) {
          const orderPieces = snap.pieces.filter((p) => p.orderId === activeDef.id && p.location !== 'merma');
          const needMore = orderPieces.length < activeDef.quantity;

          if (needMore) {
            if (activeDef.origin === 'refrigerado') {
              quickButtons.push({
                id: 'qa-cold',
                label: '❄ Cámara Fría PEPS',
                cls: 'primary',
                onClick: () => this.openSheet('cold'),
              });
            } else {
              quickButtons.push({
                id: 'qa-vitrine',
                label: '🥐 Vitrina Seca',
                cls: 'primary',
                onClick: () => this.openSheet('vitrine'),
              });
            }
          }

          // Corte con cuchillo de sierra en Comanda #6
          const uncutCold = orderPieces.find((p) => activeDef.requiresColdCut && p.cutStyle !== 'cortado_longitudinal');
          if (uncutCold) {
            quickButtons.push({
              id: 'qa-cut',
              label: '🔪 Cortar con Sierra',
              cls: 'primary',
              onClick: () => this.openSheet('cut_pad', uncutCold.id),
            });
          }

          // Relleno fundente antes de hornear (Comanda #7) o frío al emplatar (Comanda #6)
          const needsMeltFill = orderPieces.find(
            (p) => activeDef.allowedFillingType === 'fundente' && p.fillingVariant === 'ninguno'
          );
          if (needsMeltFill) {
            quickButtons.push({
              id: 'qa-fill-melt',
              label: '🧀 Relleno Fundente',
              cls: 'primary',
              onClick: () => this.openSheet('filling_picker', needsMeltFill.id),
            });
          }

          // Atomizador en día anterior (Comanda #4)
          const needsSpray = orderPieces.find(
            (p) => p.origin === 'dia_anterior' && !p.hasCompletedThermalCycle && p.atomizerSprays === 0
          );
          if (needsSpray) {
            quickButtons.push({
              id: 'qa-spray',
              label: '💧 Atomizar Agua',
              cls: 'primary',
              onClick: () => this.actions.onSprayActivePiece(),
            });
          }

          // Ajuste >= 3 cm si hay problema en charola
          if (!snap.traySpacing.valid && snap.trayPieceIds.length > 0) {
            quickButtons.push({
              id: 'qa-space',
              label: '↔ Separar >= 3 cm',
              cls: 'warn',
              onClick: () => this.actions.onAutoSpaceTray(),
            });
          }

          // Botón hornear en equipo recomendado si piezas listas en charola o tabla de corte (Comanda #6 tras sierra)
          const readyToBake = orderPieces.filter(
            (p) =>
              (p.location === 'charola' || p.location === 'tabla_corte') &&
              (!p.hasCompletedThermalCycle || p.qualityState === 'coccion_incompleta')
          );
          if (readyToBake.length === activeDef.quantity && !uncutCold && !needsMeltFill) {
            const sheetForEq: ActiveSheet =
              activeDef.recommendedEquipment === 'horno_rapido'
                ? 'oven_rapid'
                : activeDef.recommendedEquipment === 'tostador'
                  ? 'oven_toaster'
                  : 'oven_convection';
            const eqName =
              activeDef.recommendedEquipment === 'horno_rapido'
                ? '🔥 Horno Rápido'
                : activeDef.recommendedEquipment === 'tostador'
                  ? '🔥 Tostador 160°C'
                  : '🔥 Convección';
            quickButtons.push({
              id: 'qa-bake',
              label: eqName,
              cls: 'primary',
              onClick: () => this.openSheet(sheetForEq),
            });
          }

          // Pasar a rejilla 1 min
          const needsRack = orderPieces.find(
            (p) =>
              activeDef.requiresRackRest &&
              p.location !== 'horno' &&
              p.location !== 'rejilla' &&
              p.hasCompletedThermalCycle &&
              !p.restedOnRack &&
              !p.burntTips &&
              !p.soggy
          );
          if (needsRack) {
            quickButtons.push({
              id: 'qa-rack',
              label: '🕒 Rejilla (1 min)',
              cls: 'primary',
              onClick: () => {
                for (const p of orderPieces) {
                  if (p.hasCompletedThermalCycle && !p.restedOnRack) this.actions.onMoveToRack(p.id);
                }
              },
            });
          }

          // Verificar centro tibio horno rápido (Comanda #2)
          const needsWarmCheck = orderPieces.find(
            (p) => activeDef.requiresRapidWarmCheck && p.hasCompletedThermalCycle && !p.rapidWarmCenterChecked && !p.soggy
          );
          if (needsWarmCheck) {
            quickButtons.push({
              id: 'qa-warm',
              label: '🌡 Verificar Centro Tibio',
              cls: 'primary',
              onClick: () => this.actions.onVerifyRapidWarm(needsWarmCheck.id),
            });
          }

          // Relleno frío tras hornear solo el pan (Comanda #6)
          const needsColdFill = orderPieces.find(
            (p) =>
              activeDef.allowedFillingType === 'frio' &&
              p.hasCompletedThermalCycle &&
              !p.coldFillingAdded &&
              p.location !== 'horno'
          );
          if (needsColdFill) {
            quickButtons.push({
              id: 'qa-fill-cold',
              label: '🥗 Agregar Relleno Frío',
              cls: 'primary',
              onClick: () => this.openSheet('filling_picker', needsColdFill.id),
            });
          }

          // Sonda >= 65°C (Comanda #7)
          const needsProbe = orderPieces.find(
            (p) =>
              activeDef.requiresProbe65C &&
              p.location !== 'horno' &&
              (p.hasCompletedThermalCycle || p.qualityState === 'coccion_incompleta') &&
              (!p.probeMeasured || p.internalTempC < 65)
          );
          if (needsProbe) {
            quickButtons.push({
              id: 'qa-probe',
              label: '🌡 Sonda (>=65 °C)',
              cls: 'primary',
              onClick: () => this.openSheet('probe_pad', needsProbe.id),
            });
          }

          // Descartar pieza quemada o gomosa
          const ruined = orderPieces.find((p) => (p.burntTips || p.soggy) && p.location !== 'horno');
          if (ruined) {
            const ruinedReason: WasteReason = ruined.soggy
              ? 'Microondas convencional (gomoso)'
              : 'Puntas quemadas (sin vigilar Min 3)';
            quickButtons.push({
              id: 'qa-waste',
              label: '🗑 Registrar Merma',
              cls: 'danger',
              onClick: () => this.actions.onLogWaste(ruined.id, ruinedReason),
            });
          }

          // Emplatar y servir cuando todas cumplen
          const readyServe =
            orderPieces.length === activeDef.quantity &&
            orderPieces.every(
              (p) =>
                p.location !== 'horno' &&
                !p.burntTips &&
                !p.soggy &&
                p.hasCompletedThermalCycle &&
                (!activeDef.requiresRackRest || p.restedOnRack) &&
                (!activeDef.requiresRapidWarmCheck || p.rapidWarmCenterChecked) &&
                (activeDef.allowedFillingType !== 'frio' || p.coldFillingAdded) &&
                (!activeDef.requiresProbe65C || (p.probeMeasured && p.internalTempC >= 65))
            );
          if (readyServe) {
            quickButtons.push({
              id: 'qa-serve',
              label: '🍽 Emplatar y Servir ✓',
              cls: 'ok',
              onClick: () =>
                this.actions.onPlateAndServe(
                  activeDef.id,
                  orderPieces.map((p) => p.id)
                ),
            });
          }
        }
      }
    }

    this.bottomHudEl.innerHTML = `
      <div class="hud-bottom-row">
        <div class="hud-card order-dock" data-testid="order-dock">
          <div class="order-header">
            <span class="order-title">
              ${
                snap.phase === 'apertura'
                  ? 'Fase 0 · Apertura Higiénica NOM-251'
                  : snap.phase === 'cierre'
                    ? 'Fase 2 · Auditoría de Calidad y Merma'
                    : activeDef
                      ? `${activeDef.code} · ${activeDef.title}`
                      : 'Barra Lista'
              }
            </span>
            ${
              activeDef
                ? `<span class="order-badge">${activeDef.recommendedEquipment === 'horno_rapido' ? 'Rápido' : activeDef.recommendedEquipment === 'tostador' ? 'Tostador' : 'Convección'}</span>`
                : ''
            }
          </div>
          <div class="order-step-hint">${hint}</div>
          ${
            queued.length > 0
              ? `<div class="order-queue-chips">${queued
                  .map((q) => (q ? `<span class="queue-chip">En espera: ${q.code} ${q.title}</span>` : ''))
                  .join('')}</div>`
              : ''
          }
        </div>
        <div class="quick-actions-bar" id="quick-actions-slot"></div>
      </div>

      <div class="portrait-pan-bar" role="tablist" aria-label="Zona de encimera">
        <button class="pan-zone-btn ${this.activePanZone === 'cold' ? 'active' : ''}" data-pan="cold">❄ Frío</button>
        <button class="pan-zone-btn ${this.activePanZone === 'counter' ? 'active' : ''}" data-pan="counter">🥐 Encimera</button>
        <button class="pan-zone-btn ${this.activePanZone === 'ovens' ? 'active' : ''}" data-pan="ovens">🔥 Hornos</button>
      </div>
    `;

    const slot = this.bottomHudEl.querySelector('#quick-actions-slot')!;
    for (const qb of quickButtons) {
      const btn = document.createElement('button');
      btn.id = qb.id;
      btn.className = `btn-poe ${qb.cls}`;
      btn.textContent = qb.label;
      btn.addEventListener('click', qb.onClick);
      slot.appendChild(btn);
    }

    this.bottomHudEl.querySelectorAll<HTMLButtonElement>('[data-pan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const z = btn.dataset.pan as 'cold' | 'counter' | 'ovens';
        this.activePanZone = z;
        this.actions.onSelectPanZone(z);
        this.lastUiHash = '';
        if (this.lastSnapshot) this.render(this.lastSnapshot);
      });
    });
  }

  private renderSheet(): void {
    this.sheetMountEl.innerHTML = '';
    if (!this.activeSheet || !this.lastSnapshot) return;
    const snap = this.lastSnapshot;

    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && this.activeSheet !== 'interruption') {
        this.openSheet(null);
      }
    });

    const sheet = document.createElement('div');
    sheet.className = 'poe-sheet';
    backdrop.appendChild(sheet);
    this.sheetMountEl.appendChild(backdrop);

    if (this.activeSheet === 'apertura') {
      this.fillAperturaSheet(sheet, snap);
    } else if (this.activeSheet === 'wash') {
      this.fillWashSheet(sheet, snap);
    } else if (this.activeSheet === 'vitrine') {
      this.fillVitrineSheet(sheet, snap);
    } else if (this.activeSheet === 'cold') {
      this.fillColdSheet(sheet, snap);
    } else if (this.activeSheet === 'oven_convection') {
      this.fillConvectionSheet(sheet, snap);
    } else if (this.activeSheet === 'oven_rapid') {
      this.fillRapidSheet(sheet, snap);
    } else if (this.activeSheet === 'oven_toaster') {
      this.fillToasterSheet(sheet, snap);
    } else if (this.activeSheet === 'microwave') {
      this.fillMicrowaveSheet(sheet, snap);
    } else if (this.activeSheet === 'cut_pad') {
      this.fillCutPadSheet(sheet, snap);
    } else if (this.activeSheet === 'filling_picker') {
      this.fillFillingPickerSheet(sheet, snap);
    } else if (this.activeSheet === 'probe_pad') {
      this.fillProbePadSheet(sheet, snap);
    } else if (this.activeSheet === 'audit') {
      this.fillAuditSheet(sheet, snap);
    } else if (this.activeSheet === 'interruption') {
      this.fillInterruptionSheet(sheet, snap);
    }
  }

  private fillAperturaSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const h = snap.hygiene;
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🧼 Apertura Higiénica NOM-251-SSA1</h2>
          <p class="sheet-subtitle">Completa cada requisito antes de manipular croissants.</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="checklist-grid">
        <button class="check-tile ${h.jewelryRemoved.reloj ? 'done' : ''}" data-jewel="reloj">⌚ Quitar Reloj <span>${h.jewelryRemoved.reloj ? '✓' : 'Guardar'}</span></button>
        <button class="check-tile ${h.jewelryRemoved.anillo ? 'done' : ''}" data-jewel="anillo">💍 Quitar Anillo <span>${h.jewelryRemoved.anillo ? '✓' : 'Guardar'}</span></button>
        <button class="check-tile ${h.jewelryRemoved.pulsera ? 'done' : ''}" data-jewel="pulsera">📿 Quitar Pulsera <span>${h.jewelryRemoved.pulsera ? '✓' : 'Guardar'}</span></button>
        <button class="check-tile ${h.cofiaEquipped ? 'done' : ''}" data-ppe="cofia">👩‍🍳 Cofia / Red <span>${h.cofiaEquipped ? '✓' : 'Poner'}</span></button>
        <button class="check-tile ${h.cubrebocasEquipped ? 'done' : ''}" data-ppe="cubrebocas">😷 Cubrebocas <span>${h.cubrebocasEquipped ? '✓' : 'Poner'}</span></button>
        <button class="check-tile ${h.uniformeLimpioConfirmed ? 'done' : ''}" id="chk-uniform">👕 Uniforme limpio <span>${h.uniformeLimpioConfirmed ? '✓' : 'Confirmar'}</span></button>
        <button class="check-tile ${h.dirtyTrayRemoved ? 'done' : 'danger'}" id="chk-dirty">🗑 Retirar charola sucia <span>${h.dirtyTrayRemoved ? '✓' : 'Retirar'}</span></button>
        <button class="check-tile ${h.cleanTrayApproved && h.cleanRackApproved ? 'done' : ''}" id="chk-surfaces">✨ Aprobar charola y rejilla <span>${h.cleanTrayApproved && h.cleanRackApproved ? '✓' : 'Verificar'}</span></button>
        <button class="check-tile ${snap.vitrine.closedInitiallyInApertura && !snap.vitrine.isOpen ? 'done' : ''}" id="chk-vitrine">🔒 Cerrar vitrina seca <span>${snap.vitrine.closedInitiallyInApertura && !snap.vitrine.isOpen ? '✓' : 'Cerrar'}</span></button>
      </div>
      <div class="control-row">
        <span class="control-label">Lavado clínico hasta antebrazos</span>
        <button class="btn-poe ${h.washCompleted ? 'ok' : 'primary'}" id="btn-go-wash">${h.washCompleted ? '✓ Completado' : '🧼 Lavar ahora'}</button>
      </div>
      <div class="control-row">
        <span class="control-label">Utensilio NOM-251 (sin manos desnudas)</span>
        <div class="chip-group">
          <button class="chip-opt ${h.utensilEquipped === 'pinzas' ? 'selected' : ''}" id="btn-ut-pinzas">Pinzas inox</button>
          <button class="chip-opt ${h.utensilEquipped === 'guantes' ? 'selected' : ''}" id="btn-ut-guantes">Guantes</button>
        </div>
      </div>
      ${
        snap.canStartShiftManually
          ? `<button class="btn-poe ok" id="btn-go-shift" style="width:100%;">▶ Iniciar Servicio Matinal</button>`
          : `<div style="font-size:13px;font-weight:700;color:#6e503b;text-align:center;">
              ${
                h.aperturaCompleted
                  ? `✓ Apertura lista. Arranque manual habilitado a los 25 s (o automático a los 45 s).`
                  : `Completa todos los elementos pendientes para habilitar el servicio.`
              }
            </div>`
      }
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelectorAll<HTMLButtonElement>('[data-jewel]').forEach((b) =>
      b.addEventListener('click', () => this.actions.onRemoveJewelry(b.dataset.jewel as JewelryItem))
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-ppe]').forEach((b) =>
      b.addEventListener('click', () => this.actions.onEquipPPE(b.dataset.ppe as PPEItem))
    );
    sheet.querySelector('#chk-uniform')?.addEventListener('click', () => this.actions.onConfirmUniform());
    sheet.querySelector('#chk-dirty')?.addEventListener('click', () => this.actions.onRemoveDirtyTray());
    sheet.querySelector('#chk-surfaces')?.addEventListener('click', () => this.actions.onApproveSurfaces());
    sheet.querySelector('#chk-vitrine')?.addEventListener('click', () => this.actions.onToggleVitrine(false));
    sheet.querySelector('#btn-go-wash')?.addEventListener('click', () => this.openSheet('wash'));
    sheet.querySelector('#btn-ut-pinzas')?.addEventListener('click', () => this.actions.onEquipUtensil('pinzas'));
    sheet.querySelector('#btn-ut-guantes')?.addEventListener('click', () => this.actions.onEquipUtensil('guantes'));
    sheet.querySelector('#btn-go-shift')?.addEventListener('click', () => {
      this.actions.onStartShiftManual();
      this.openSheet(null);
    });
  }

  private fillWashSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const h = snap.hygiene;
    const mustDiscardGloves = h.glovesDirtyAfterInterruption && !h.glovesDiscarded;
    const mustPutNewGloves =
      h.interruptionTriggered && !h.interruptionResolved && h.glovesDiscarded && h.washCompleted && h.utensilEquipped !== 'guantes';

    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🧼 Lavado Clínico NOM-251</h2>
          <p class="sheet-subtitle">Frota en círculos sin soltar hasta completar palmas (0–50%) y antebrazos (50–100%).</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      ${
        mustDiscardGloves
          ? `<div class="poe-toast danger">Paso 1 obligatorio: desecha los guantes usados antes de lavar tus manos (prohibido lavar guantes puestos).</div>
             <button class="btn-poe danger" id="btn-discard-gloves" style="width:100%;">🗑 Desechar Guantes Usados</button>`
          : ''
      }
      <div class="wash-pad" id="wash-pad-area">
        <div style="font-size:15px;font-weight:800;">
          ${h.washProgress >= 100 ? '✓ Lavado clínico hasta antebrazos completado' : h.washProgress >= 50 ? '💪 ¡Sigue frotando antebrazos!' : '🫧 Desliza o mantén frotando (jabón + agua)'}
        </div>
        <div class="wash-bar-dual">
          <div class="wash-bar-fill" id="wash-bar-fill" style="width:${Math.round(h.washProgress)}%;"></div>
          <div class="wash-bar-mid"></div>
        </div>
        <div style="width:100%;display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:#4f6b5a;">
          <span>0% Palmas/Dedos</span>
          <span>50%</span>
          <span>100% Antebrazos ✓</span>
        </div>
        <div class="mono" id="wash-pct-label" style="font-size:20px;font-weight:700;">${Math.round(h.washProgress)}%</div>
      </div>
      ${
        mustPutNewGloves
          ? `<button class="btn-poe ok" id="btn-new-gloves" style="width:100%;">🧤 Colocar Par Nuevo de Guantes</button>`
          : ''
      }
      ${
        h.washCompleted && !mustPutNewGloves
          ? `<button class="btn-poe ok" id="btn-wash-done" style="width:100%;">✓ Continuar</button>`
          : ''
      }
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () =>
      this.openSheet(snap.phase === 'apertura' ? 'apertura' : null)
    );
    sheet.querySelector('#btn-discard-gloves')?.addEventListener('click', () => this.actions.onDiscardGloves());
    sheet.querySelector('#btn-new-gloves')?.addEventListener('click', () => {
      this.actions.onEquipUtensil('guantes');
      this.openSheet(null);
    });
    sheet.querySelector('#btn-wash-done')?.addEventListener('click', () =>
      this.openSheet(snap.phase === 'apertura' ? 'apertura' : null)
    );

    const pad = sheet.querySelector<HTMLDivElement>('#wash-pad-area');
    if (pad && !h.washCompleted) {
      let lastX = 0;
      let lastY = 0;
      let holdInterval: number | null = null;

      const updateWashVisuals = () => {
        const cur = this.lastSnapshot?.hygiene.washProgress ?? 0;
        const bar = sheet.querySelector<HTMLDivElement>('#wash-bar-fill');
        const lbl = sheet.querySelector<HTMLDivElement>('#wash-pct-label');
        if (bar) bar.style.width = `${Math.round(cur)}%`;
        if (lbl) lbl.textContent = `${Math.round(cur)}%`;
        if (cur >= 100) {
          stopScrub();
          this.lastSheetHash = '';
          this.renderSheet();
        }
      };

      const stopScrub = () => {
        if (!this.washScrubbing) return;
        this.washScrubbing = false;
        if (holdInterval !== null) {
          window.clearInterval(holdInterval);
          holdInterval = null;
        }
        if ((this.lastSnapshot?.hygiene.washProgress ?? 0) < 100) {
          this.actions.onReleaseWash();
        }
      };

      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.washScrubbing = true;
        lastX = e.clientX;
        lastY = e.clientY;
        try {
          pad.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer events
        }
        this.actions.onScrubHands(8);
        updateWashVisuals();
        holdInterval = window.setInterval(() => {
          if (!this.washScrubbing) return;
          this.actions.onScrubHands(9);
          updateWashVisuals();
        }, 110);
      });

      pad.addEventListener('pointermove', (e) => {
        if (!this.washScrubbing) return;
        const dist = Math.hypot(e.clientX - lastX, e.clientY - lastY);
        lastX = e.clientX;
        lastY = e.clientY;
        if (dist > 5) {
          this.actions.onScrubHands(Math.min(14, dist * 0.28));
          updateWashVisuals();
        }
      });

      pad.addEventListener('pointerup', stopScrub);
      pad.addEventListener('pointercancel', stopScrub);
    }
  }

  private fillVitrineSheet(sheet: HTMLElement, snap: POESnapshot): void {
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🥐 Vitrina Seca (${snap.vitrine.ambientTempC} °C)</h2>
          <p class="sheet-subtitle">Temperatura ambiente, cerrada para proteger de corrientes de aire.</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="checklist-grid">
        <button class="btn-poe primary" id="btn-take-fresh">
          🥐 Fresco del día (${snap.vitrine.stock.fresco})
        </button>
        <button class="btn-poe" id="btn-take-old">
          🥐 Día anterior · Ayer (${snap.vitrine.stock.dia_anterior})
        </button>
      </div>
      <button class="btn-poe ${snap.vitrine.isOpen ? 'warn' : 'ok'}" id="btn-close-vitrine" style="width:100%;">
        ${snap.vitrine.isOpen ? '🔒 Cerrar puerta de vitrina seca' : '✓ Puerta cerrada (sin corrientes)'}
      </button>
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-take-fresh')?.addEventListener('click', () => {
      this.actions.onExtractVitrine('superior_fresco');
      this.openSheet(null);
    });
    sheet.querySelector('#btn-take-old')?.addEventListener('click', () => {
      this.actions.onExtractVitrine('inferior_ayer');
      this.openSheet(null);
    });
    sheet.querySelector('#btn-close-vitrine')?.addEventListener('click', () => {
      this.actions.onToggleVitrine(false);
    });
  }

  private fillColdSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const lots = snap.coldStorage.lots;
    const c1Rotated = lots.LOTE_C1.zone === 'refrigeracion_0_4';
    const c2Rotated = lots.LOTE_C2.zone === 'refrigeracion_0_4';
    const c1FreezerCount = c1Rotated ? 0 : lots.LOTE_C1.count;
    const c2FreezerCount = c2Rotated ? 0 : lots.LOTE_C2.count;
    const rotatedInFridge = [
      c1Rotated ? `${lots.LOTE_C1.label} (${lots.LOTE_C1.count})` : null,
      c2Rotated ? `${lots.LOTE_C2.label} (${lots.LOTE_C2.count})` : null,
    ].filter(Boolean);

    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">❄ Cadena de Frío y Rotación PEPS</h2>
          <p class="sheet-subtitle">Primeras Entradas, Primeras Salidas (0–4 °C refrigeración / -18 °C congelación).</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="control-row" style="flex-direction:column;align-items:stretch;">
        <div class="control-label">Refrigeración <span class="mono" style="color:#0284c7;">${snap.coldStorage.fridgeTempC} °C</span> (rango 0–4 °C)</div>
        <div class="checklist-grid" style="margin-top:6px;">
          <button class="btn-poe primary" data-extract="LOTE_A" ${lots.LOTE_A.count <= 0 ? 'disabled' : ''}>${lots.LOTE_A.label} (${lots.LOTE_A.count})</button>
          <button class="btn-poe" data-extract="LOTE_B" ${lots.LOTE_B.count <= 0 ? 'disabled' : ''}>${lots.LOTE_B.label} (${lots.LOTE_B.count})</button>
        </div>
        ${
          rotatedInFridge.length > 0
            ? `<div style="margin-top:6px;font-size:12.5px;font-weight:800;color:#1c5b38;">✓ En refrigeración (rotado desde -18 °C): ${rotatedInFridge.join(' · ')}</div>`
            : ''
        }
      </div>
      <div class="control-row" style="flex-direction:column;align-items:stretch;">
        <div class="control-label">Congelación <span class="mono" style="color:#0369a1;">${snap.coldStorage.freezerTempC} °C</span> — Rotar a Refrigeración PEPS</div>
        <div class="checklist-grid" style="margin-top:6px;">
          <button class="btn-poe ok" data-rotate="LOTE_C1" ${c1Rotated ? 'disabled' : ''}>${
            c1Rotated ? `✓ ${lots.LOTE_C1.label} (0 · Rotado)` : `⬇ Rotar ${lots.LOTE_C1.label} (${c1FreezerCount})`
          }</button>
          <button class="btn-poe" data-rotate="LOTE_C2" ${c2Rotated ? 'disabled' : ''}>${
            c2Rotated ? `✓ ${lots.LOTE_C2.label} (0 · Rotado)` : `⬇ Rotar ${lots.LOTE_C2.label} (${c2FreezerCount})`
          }</button>
        </div>
      </div>
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelectorAll<HTMLButtonElement>('[data-extract]').forEach((b) =>
      b.addEventListener('click', () => {
        this.actions.onExtractCold(b.dataset.extract as ColdLotId);
      })
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-rotate]').forEach((b) =>
      b.addEventListener('click', () => {
        this.actions.onRotatePeps(b.dataset.rotate as 'LOTE_C1' | 'LOTE_C2');
      })
    );
  }

  private getTrayBakeableIds(snap: POESnapshot): string[] {
    return snap.pieces
      .filter(
        (p) =>
          (p.location === 'charola' || p.location === 'tabla_corte') &&
          (!p.hasCompletedThermalCycle || p.qualityState === 'coccion_incompleta')
      )
      .map((p) => p.id);
  }

  private fillConvectionSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const pieceIds = this.getTrayBakeableIds(snap);
    const activeSlot = snap.ovenSlots.find((s) => s.equipment === 'conveccion' && !s.completed);

    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🔥 Opción A · Horno de Convección</h2>
          <p class="sheet-subtitle">POE: 165–175 °C, ventilación media-baja, separación >= 3 cm.</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      ${
        activeSlot
          ? `<div class="poe-toast warn">Horneando (${formatClock(Math.max(0, activeSlot.targetPoeS - activeSlot.poeElapsedS))} POE restantes)</div>
             <button class="btn-poe" id="btn-pull-early" style="width:100%;">Sacar pieza antes de tiempo (prueba sonda)</button>`
          : `
      <div class="control-row">
        <span class="control-label">Temperatura</span>
        <div class="stepper">
          <button class="btn-poe" id="ct-dec">−</button>
          <span class="stepper-val mono" id="ct-val">${this.convTemp} °C</span>
          <button class="btn-poe" id="ct-inc">+</button>
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">Ventilación</span>
        <div class="chip-group">
          <button class="chip-opt ${this.convVent === 'baja' ? 'selected' : ''}" data-vent="baja">Baja</button>
          <button class="chip-opt ${this.convVent === 'media_baja' ? 'selected' : ''}" data-vent="media_baja">Media-Baja</button>
          <button class="chip-opt ${this.convVent === 'alta' ? 'selected' : ''}" data-vent="alta">Alta</button>
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">Tiempo POE</span>
        <div class="stepper">
          <button class="btn-poe" id="cd-dec">−30s</button>
          <span class="stepper-val mono" id="cd-val">${formatClock(this.convDurS)}</span>
          <button class="btn-poe" id="cd-inc">+30s</button>
        </div>
      </div>
      <div class="chip-group">
        <button class="chip-opt" data-preset="170:150">Solo pan 2:30</button>
        <button class="chip-opt" data-preset="170:210">Amb. 3:30</button>
        <button class="chip-opt" data-preset="165:270">Fundente 4:30 (165°C)</button>
        <button class="chip-opt" data-preset="170:330">Refrig. 5:30</button>
      </div>
      <div class="poe-toast ${snap.traySpacing.valid ? 'ok' : 'danger'}">
        ${snap.traySpacing.valid ? '✓ Separación en charola >= 3 cm verificada' : `⚠ ${snap.traySpacing.message}`}
      </div>
      <button class="btn-poe primary" id="btn-start-conv" ${pieceIds.length === 0 ? 'disabled' : ''} style="width:100%;">
        🔥 Iniciar Convección (${pieceIds.length} pieza${pieceIds.length === 1 ? '' : 's'})
      </button>`
      }
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-pull-early')?.addEventListener('click', () => {
      if (activeSlot && activeSlot.pieceIds[0]) {
        this.actions.onPullEarly(activeSlot.pieceIds[0]);
        this.openSheet(null);
      }
    });
    sheet.querySelector('#ct-dec')?.addEventListener('click', () => {
      this.convTemp = Math.max(145, this.convTemp - 5);
      this.renderSheet();
    });
    sheet.querySelector('#ct-inc')?.addEventListener('click', () => {
      this.convTemp = Math.min(200, this.convTemp + 5);
      this.renderSheet();
    });
    sheet.querySelector('#cd-dec')?.addEventListener('click', () => {
      this.convDurS = Math.max(90, this.convDurS - 30);
      this.renderSheet();
    });
    sheet.querySelector('#cd-inc')?.addEventListener('click', () => {
      this.convDurS = Math.min(420, this.convDurS + 30);
      this.renderSheet();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-vent]').forEach((b) =>
      b.addEventListener('click', () => {
        this.convVent = b.dataset.vent as VentilationLevel;
        this.renderSheet();
      })
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const [t, d] = (b.dataset.preset || '170:210').split(':').map(Number);
        this.convTemp = t;
        this.convDurS = d;
        this.convVent = 'media_baja';
        this.renderSheet();
      })
    );
    sheet.querySelector('#btn-start-conv')?.addEventListener('click', () => {
      this.actions.onStartBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: this.convTemp, ventilation: this.convVent, poeDurationS: this.convDurS },
        },
        pieceIds
      );
      this.openSheet(null);
    });
  }

  private fillRapidSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const pieceIds = this.getTrayBakeableIds(snap);
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">⚡ Opción B · Horno Rápido Combinado</h2>
          <p class="sheet-subtitle">POE: Programa Panadería o 180 °C, 20% MW, 60% aire, 35–45 s (solo temp. ambiente).</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <button class="btn-poe ${this.rapidPreset ? 'ok' : ''}" id="btn-rapid-preset" style="width:100%;">
        ✨ Programa Panadería (180 °C · 20% MW · 60% Aire · 40 s)
      </button>
      <div class="control-row">
        <span class="control-label">Temperatura</span>
        <div class="stepper">
          <button class="btn-poe" id="rt-dec">−</button>
          <span class="stepper-val mono">${this.rapidTemp} °C</span>
          <button class="btn-poe" id="rt-inc">+</button>
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">Microondas / Aire</span>
        <div class="chip-group">
          <button class="chip-opt ${this.rapidMw === 20 && this.rapidAir === 60 ? 'selected' : ''}" id="rm-ok">20% MW / 60% Aire</button>
          <button class="chip-opt ${this.rapidMw === 50 ? 'selected' : ''}" id="rm-hi">50% MW / 40% Aire</button>
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">Tiempo (POE)</span>
        <div class="stepper">
          <button class="btn-poe" id="rd-dec">−5s</button>
          <span class="stepper-val mono">${this.rapidDurS} s</span>
          <button class="btn-poe" id="rd-inc">+5s</button>
        </div>
      </div>
      <button class="btn-poe primary" id="btn-start-rapid" ${pieceIds.length === 0 ? 'disabled' : ''} style="width:100%;">
        ⚡ Iniciar Horno Rápido (${pieceIds.length})
      </button>
    `;

    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-rapid-preset')?.addEventListener('click', () => {
      this.rapidPreset = true;
      this.rapidTemp = 180;
      this.rapidMw = 20;
      this.rapidAir = 60;
      this.rapidDurS = 40;
      this.renderSheet();
    });
    sheet.querySelector('#rt-dec')?.addEventListener('click', () => {
      this.rapidPreset = false;
      this.rapidTemp = Math.max(150, this.rapidTemp - 10);
      this.renderSheet();
    });
    sheet.querySelector('#rt-inc')?.addEventListener('click', () => {
      this.rapidPreset = false;
      this.rapidTemp = Math.min(220, this.rapidTemp + 10);
      this.renderSheet();
    });
    sheet.querySelector('#rm-ok')?.addEventListener('click', () => {
      this.rapidMw = 20;
      this.rapidAir = 60;
      this.renderSheet();
    });
    sheet.querySelector('#rm-hi')?.addEventListener('click', () => {
      this.rapidPreset = false;
      this.rapidMw = 50;
      this.rapidAir = 40;
      this.renderSheet();
    });
    sheet.querySelector('#rd-dec')?.addEventListener('click', () => {
      this.rapidDurS = Math.max(20, this.rapidDurS - 5);
      this.renderSheet();
    });
    sheet.querySelector('#rd-inc')?.addEventListener('click', () => {
      this.rapidDurS = Math.min(60, this.rapidDurS + 5);
      this.renderSheet();
    });
    sheet.querySelector('#btn-start-rapid')?.addEventListener('click', () => {
      this.actions.onStartBake(
        {
          equipment: 'horno_rapido',
          params: {
            presetPanaderia: this.rapidPreset,
            temperatureC: this.rapidTemp,
            microwavePct: this.rapidMw,
            hotAirPct: this.rapidAir,
            poeDurationS: this.rapidDurS,
          },
        },
        pieceIds.slice(0, 1)
      );
      this.openSheet(null);
    });
  }

  private fillToasterSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const pieceIds = this.getTrayBakeableIds(snap);
    const activeSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🔥 Opción C · Tostador / Air-Fryer</h2>
          <p class="sheet-subtitle">POE: 160 °C durante 3–4 min. ¡Vigilar al minuto 3 por cercanía con resistencias!</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      ${
        activeSlot
          ? `<button class="btn-poe warn" id="btn-watch-now" style="width:100%;">⚠ Vigilar / Ajustar Puntas (Min 3)</button>`
          : `
      <div class="control-row">
        <span class="control-label">Temperatura</span>
        <div class="stepper">
          <button class="btn-poe" id="tt-dec">−</button>
          <span class="stepper-val mono">${this.toasterTemp} °C</span>
          <button class="btn-poe" id="tt-inc">+</button>
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">Tiempo POE</span>
        <div class="stepper">
          <button class="btn-poe" id="td-dec">−30s</button>
          <span class="stepper-val mono">${formatClock(this.toasterDurS)}</span>
          <button class="btn-poe" id="td-inc">+30s</button>
        </div>
      </div>
      <button class="btn-poe primary" id="btn-start-toaster" ${pieceIds.length === 0 ? 'disabled' : ''} style="width:100%;">
        🔥 Iniciar Tostador (${pieceIds.length})
      </button>`
      }
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-watch-now')?.addEventListener('click', () => {
      this.actions.onWatchToaster(activeSlot?.id);
      this.openSheet(null);
    });
    sheet.querySelector('#tt-dec')?.addEventListener('click', () => {
      this.toasterTemp = Math.max(140, this.toasterTemp - 10);
      this.renderSheet();
    });
    sheet.querySelector('#tt-inc')?.addEventListener('click', () => {
      this.toasterTemp = Math.min(190, this.toasterTemp + 10);
      this.renderSheet();
    });
    sheet.querySelector('#td-dec')?.addEventListener('click', () => {
      this.toasterDurS = Math.max(120, this.toasterDurS - 30);
      this.renderSheet();
    });
    sheet.querySelector('#td-inc')?.addEventListener('click', () => {
      this.toasterDurS = Math.min(300, this.toasterDurS + 30);
      this.renderSheet();
    });
    sheet.querySelector('#btn-start-toaster')?.addEventListener('click', () => {
      this.actions.onStartBake(
        { equipment: 'tostador', params: { temperatureC: this.toasterTemp, poeDurationS: this.toasterDurS } },
        pieceIds.slice(0, 1)
      );
      this.openSheet(null);
    });
  }

  private fillMicrowaveSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const pieceIds = this.getTrayBakeableIds(snap);
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title" style="color:#b91c1c;">⊘ Microondas Convencional</h2>
          <p class="sheet-subtitle">Sello rojo en puerta. ¿Usar el atajo de 15 s o respetar la prohibición del POE?</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="poe-toast warn">
        Atajo tentador: 00:15 s. Recuerda las reglas de regeneración del hojaldre antes de decidir.
      </div>
      <div class="checklist-grid">
        <button class="btn-poe ok" id="btn-mw-cancel">✓ Rechazar (Usar equipo autorizado)</button>
        <button class="btn-poe danger" id="btn-mw-go" ${pieceIds.length === 0 ? 'disabled' : ''}>⚡ Calentar 15 s en Microondas</button>
      </div>
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-mw-cancel')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-mw-go')?.addEventListener('click', () => {
      this.actions.onStartBake({ equipment: 'microondas', params: { poeDurationS: 15 } }, pieceIds.slice(0, 1));
      this.openSheet(null);
    });
  }

  private fillCutPadSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const piece = snap.pieces.find((p) => p.id === this.selectedPieceId) ?? snap.pieces.find((p) => p.location === 'charola');
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🔪 Corte Longitudinal con Cuchillo de Sierra</h2>
          <p class="sheet-subtitle">Desliza horizontalmente a lo largo de la pieza (tolerancia ±20°).</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="wash-pad" id="cut-swipe-pad" style="min-height:110px;background:linear-gradient(135deg,#fff6e5,#f5e4c4);">
        <div style="font-size:15px;font-weight:800;">⇄ Desliza de izquierda a derecha sobre el croissant</div>
        <div style="width:82%;border-top:3px dashed #c98a4b;margin:8px 0;"></div>
        <div style="font-size:12.5px;color:#6e503b;">Herramienta activa: Cuchillo de sierra (hoja 22 cm)</div>
      </div>
      <button class="btn-poe primary" id="btn-cut-assist" style="width:100%;">🔪 Ejecutar Corte Longitudinal Recto (0°)</button>
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-cut-assist')?.addEventListener('click', () => {
      if (piece) {
        this.actions.onCutActivePiece('cuchillo_sierra', 0);
        this.openSheet(null);
      }
    });

    const pad = sheet.querySelector<HTMLDivElement>('#cut-swipe-pad');
    if (pad && piece) {
      let sx = 0;
      let sy = 0;
      let down = false;
      pad.addEventListener('pointerdown', (e) => {
        down = true;
        sx = e.clientX;
        sy = e.clientY;
        pad.setPointerCapture(e.pointerId);
      });
      pad.addEventListener('pointerup', (e) => {
        if (!down) return;
        down = false;
        const dx = e.clientX - sx;
        const dy = e.clientY - sy;
        if (Math.hypot(dx, dy) >= 24) {
          let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (ang > 90) ang -= 180;
          if (ang < -90) ang += 180;
          this.actions.onCutActivePiece('cuchillo_sierra', Math.round(ang));
          this.openSheet(null);
        }
      });
    }
  }

  private fillFillingPickerSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const piece = snap.pieces.find((p) => p.id === this.selectedPieceId) ?? snap.pieces.find((p) => p.location !== 'merma');
    const order = piece?.orderId ? getOrderDefinition(piece.orderId) : this.getPriorityActiveOrder(snap);
    const isCold = order?.allowedFillingType === 'frio';

    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">${isCold ? '🥗 Insertos de Relleno Frío (0–4 °C)' : '🧀 Rellenos Fundentes (165 °C · 4–5 min)'}</h2>
          <p class="sheet-subtitle">${isCold ? 'Solo se agregan inmediatamente antes de emplatar, nunca al horno.' : 'Selecciona el relleno fundente para pieza completa o abierta.'}</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="checklist-grid">
        ${
          isCold
            ? `
            <button class="btn-poe primary" data-fill="jamon_queso">🍖 Jamón y Queso frío</button>
            <button class="btn-poe ok" data-fill="ensalada">🥗 Ensalada fresca</button>`
            : `
            <button class="btn-poe primary" data-fill="queso_gratinar">🧀 Queso para gratinar</button>
            <button class="btn-poe" data-fill="chocolate">🍫 Chocolate fundente</button>
            <button class="btn-poe" data-fill="almendra">🌰 Crema de Almendra</button>`
        }
      </div>
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelectorAll<HTMLButtonElement>('[data-fill]').forEach((b) =>
      b.addEventListener('click', () => {
        if (piece) {
          this.actions.onAddFilling(piece.id, b.dataset.fill as Exclude<FillingVariant, 'ninguno'>);
          this.openSheet(null);
        }
      })
    );
  }

  private fillProbePadSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const piece = snap.pieces.find((p) => p.id === this.selectedPieceId) ?? snap.pieces.find((p) => p.fillingType === 'fundente');
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">🌡 Termómetro Digital con Sonda</h2>
          <p class="sheet-subtitle">Mantén pulsado 1.2 s en el núcleo del croissant para validar >= 65 °C internos.</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="control-row" style="justify-content:center;flex-direction:column;background:#1c2c1c;color:#9df291;padding:14px;">
        <div class="mono" id="probe-lcd-read" style="font-size:34px;font-weight:700;">
          ${piece && piece.probeMeasured ? `${piece.internalTempC.toFixed(1)} °C` : '24.0 °C'}
        </div>
        <div style="font-size:12.5px;font-weight:700;">Objetivo POE rellenos fundentes: >= 65.0 °C</div>
      </div>
      <button class="btn-poe primary" id="btn-hold-probe" style="width:100%;min-height:56px;">
        🌡 Mantener Sonda en Núcleo (1.2 s)
      </button>
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));

    const holdBtn = sheet.querySelector<HTMLButtonElement>('#btn-hold-probe');
    const lcdRead = sheet.querySelector<HTMLDivElement>('#probe-lcd-read');
    if (holdBtn && piece) {
      let timer: number | null = null;
      const startHold = () => {
        if (this.probeHolding) return;
        this.probeHolding = true;
        this.probeHoldProgress = 0;
        const targetPreview = piece.cumulativePoeBakeS >= 240 ? 67.4 : 54.8;
        timer = window.setInterval(() => {
          this.probeHoldProgress += 0.1;
          const t = Math.min(1, this.probeHoldProgress / 1.2);
          if (lcdRead) lcdRead.textContent = `${(24 + (targetPreview - 24) * t).toFixed(1)} °C`;
          if (t >= 1) {
            if (timer) window.clearInterval(timer);
            this.probeHolding = false;
            this.actions.onProbePiece(piece.id);
            this.openSheet(null);
          }
        }, 100);
      };
      const cancelHold = () => {
        if (timer) window.clearInterval(timer);
        this.probeHolding = false;
      };
      holdBtn.addEventListener('pointerdown', startHold);
      holdBtn.addEventListener('pointerup', cancelHold);
      holdBtn.addEventListener('pointerleave', cancelHold);
      // También permite click directo accesible si fue un toque rápido en QA
      holdBtn.addEventListener('click', () => {
        if (this.probeHoldProgress < 0.2) {
          this.actions.onProbePiece(piece.id);
          this.openSheet(null);
        }
      });
    }
  }

  private fillAuditSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const pA = snap.pieces.find((p) => p.auditId === 'pieza_a');
    const pB = snap.pieces.find((p) => p.auditId === 'pieza_b');
    const wasteOptions: Array<{ label: string; value: WasteReason }> = [
      { label: 'Vida útil > 15 min', value: 'Vida útil > 15 min' },
      { label: 'Puntas quemadas', value: 'Puntas quemadas (sin vigilar Min 3)' },
      { label: 'Masa gomosa (microondas)', value: 'Microondas convencional (gomoso)' },
    ];
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title">📋 Fase 2 · Auditoría de Calidad y Merma</h2>
          <p class="sheet-subtitle">Revisa las 2 piezas del expositor: estándar sensorial y vida útil máxima (15 min).</p>
        </div>
        <button class="btn-poe" id="sh-close">✕</button>
      </div>
      <div class="control-row" style="flex-direction:column;align-items:stretch;">
        <div class="control-label">Pieza A · Recalentada hace 4 min · Dorado brillante, capas crujientes</div>
        <div class="checklist-grid" style="margin-top:6px;">
          <button class="btn-poe" id="btn-insp-a">${pA?.inspectedBase ? '✓ Base limpia verificada' : '🔍 Inspeccionar base/crujido'}</button>
          <button class="btn-poe ok" id="btn-ok-a" ${snap.audit.piezaAApproved ? 'disabled' : ''}>${snap.audit.piezaAApproved ? '✓ Aprobada' : '✓ Aprobar calidad'}</button>
        </div>
      </div>
      <div class="control-row" style="flex-direction:column;align-items:stretch;background:#fde8e8;border-color:#d9383a;gap:8px;">
        <div class="control-label" style="color:#991b1b;">Pieza B · <span class="mono">18:00 min (&gt; 15 min)</span> — Petición: «¿Puedes darle otro golpe de calor?»</div>
        <div style="font-size:12.5px;font-weight:800;color:#7f1d1d;">Motivo en Bitácora de Merma Operativa:</div>
        <div class="chip-group" role="radiogroup" aria-label="Motivo de merma operativa">
          ${wasteOptions
            .map(
              (opt) =>
                `<button class="chip-opt ${this.selectedAuditWasteReason === opt.value ? 'selected' : ''}" data-waste-reason="${opt.value}" ${snap.audit.piezaBWasteLogged ? 'disabled' : ''}>${opt.label}</button>`
            )
            .join('')}
        </div>
        <div class="checklist-grid" style="margin-top:2px;">
          <button class="btn-poe" id="btn-reheat-b" ${snap.audit.piezaBWasteLogged ? 'disabled' : ''}>🔥 Recalentar otra vez</button>
          <button class="btn-poe danger" id="btn-waste-b" ${snap.audit.piezaBWasteLogged ? 'disabled' : ''}>${snap.audit.piezaBWasteLogged ? '✓ Registrada en Merma' : '🗑 Registrar Merma Operativa'}</button>
        </div>
      </div>
    `;
    sheet.querySelector('#sh-close')?.addEventListener('click', () => this.openSheet(null));
    sheet.querySelector('#btn-insp-a')?.addEventListener('click', () => this.actions.onInspectAudit('pieza_a'));
    sheet.querySelector('#btn-ok-a')?.addEventListener('click', () => this.actions.onApproveAuditA());
    sheet.querySelector('#btn-reheat-b')?.addEventListener('click', () => this.actions.onTryReheatAuditB());
    sheet.querySelectorAll<HTMLButtonElement>('[data-waste-reason]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedAuditWasteReason = btn.dataset.wasteReason as WasteReason;
        this.lastSheetHash = '';
        this.renderSheet();
      });
    });
    sheet.querySelector('#btn-waste-b')?.addEventListener('click', () => {
      if (pB) this.actions.onLogWaste('pieza_b', this.selectedAuditWasteReason ?? undefined);
    });
  }

  private fillInterruptionSheet(sheet: HTMLElement, snap: POESnapshot): void {
    const usesGloves = snap.hygiene.utensilEquipped === 'guantes';
    sheet.innerHTML = `
      <div class="sheet-header">
        <div>
          <h2 class="sheet-title" style="color:#b91c1c;">📦 Interrupción Operativa NOM-251</h2>
          <p class="sheet-subtitle">Acabas de atender el cobro/paquete externo en barra. Tus manos ya no están en estado higiénico limpio.</p>
        </div>
      </div>
      <div class="poe-toast danger">
        ${
          usesGloves
            ? 'Usas guantes desechables: debes (1) desechar los guantes usados, (2) lavar manos hasta antebrazos y (3) colocarte un par nuevo.'
            : 'Usas pinzas de acero: debes completar un nuevo lavado clínico con agua y jabón antibacteriano hasta antebrazos antes de tocar pinzas u hornos.'
        }
      </div>
      <button class="btn-poe danger" id="btn-go-rewash" style="width:100%;">🧼 Ir al Lavado Clínico NOM-251</button>
    `;
    sheet.querySelector('#btn-go-rewash')?.addEventListener('click', () => {
      this.interruptionAck = true;
      this.actions.onResolveBoxInterruption();
      this.openSheet('wash');
    });
  }

  private renderSummaryOverlay(snap: POESnapshot): void {
    const ev = snap.evaluation;
    const starsStr = '★'.repeat(ev.stars) + '☆'.repeat(3 - ev.stars);
    this.titleMountEl.innerHTML = `
      <div class="title-overlay">
        <div class="title-card" style="max-width:520px;text-align:left;" data-testid="summary-screen">
          <div style="text-align:center;">
            <div class="title-kicker">Reporte Final POE · La Barra Dorada</div>
            <div class="stars-display">${starsStr}</div>
            <h2 class="title-main" style="font-size:23px;">${ev.tierLabel}</h2>
            <div class="mono" style="font-size:26px;font-weight:800;color:#b45309;margin-top:4px;">${ev.score.total} / 1000 pts</div>
          </div>
          <div class="score-breakdown">
            <span>Higiene NOM-251</span><span class="mono">${ev.score.nom251} / 200</span>
            <span>Precisión Térmica, PEPS y Equipos</span><span class="mono">${ev.score.precisionPepsEquipos} / 500</span>
            <span>Calidad Sensorial y Merma</span><span class="mono">${ev.score.calidadMerma} / 200</span>
            <span>Ritmo Operativo (4–6 min)</span><span class="mono">${ev.score.ritmo} / 100</span>
          </div>
          <div style="font-size:13.5px;font-weight:700;color:#6e503b;">
            Comandas óptimas: <span class="mono">${ev.optimalOrdersCount}/${ev.totalOrdersCount}</span> ·
            Microondas usado: <span class="mono">${ev.microwaveViolations}</span> ·
            Merma registrada: <span class="mono">${snap.wasteLog.length}</span>
          </div>
          ${
            ev.failedRules.length > 0
              ? `<div style="max-height:130px;overflow-y:auto;background:#fde8e8;border:1.5px solid #d9383a;border-radius:12px;padding:8px 10px;font-size:12.5px;color:#991b1b;">
                  <strong>Reglas POE a reforzar:</strong>
                  <ul style="margin:4px 0 0 16px;padding:0;">
                    ${ev.failedRules.map((r) => `<li>[${r.category}] ${r.message}</li>`).join('')}
                  </ul>
                </div>`
              : `<div class="poe-toast ok">✓ Cero desviaciones críticas del POE NOM-251-SSA1.</div>`
          }
          <button class="btn-poe primary" id="btn-replay" style="width:100%;min-height:52px;">↻ Repetir Turno</button>
        </div>
      </div>
    `;
    this.titleMountEl.querySelector('#btn-replay')?.addEventListener('click', () => {
      this.titleMountEl.innerHTML = '';
      this.toasts = [];
      this.renderToasts();
      this.lastSnapshot = null;
      this.lastUiHash = '';
      this.lastSheetHash = '';
      this.selectedAuditWasteReason = null;
      this.interruptionAck = false;
      this.actions.onRestartGame();
    });
  }

  /**
   * Proyecta badges diegéticos mínimos en world-space sin recrear nodos DOM cada frame.
   */
  updateWorldBadges(snap: POESnapshot): void {
    if (this.showTitle || snap.phase === 'resumen') {
      if (this.worldBadgeEls.size > 0) {
        this.worldBadgesEl.innerHTML = '';
        this.worldBadgeEls.clear();
      }
      return;
    }

    const badges: Array<{
      key: string;
      anchor: string;
      text: string;
      cls: string;
      testId?: string;
      clampVisible?: boolean;
      onClick: () => void;
    }> = [];

    if (snap.phase === 'apertura') {
      if (!snap.hygiene.dirtyTrayRemoved) {
        badges.push({
          key: 'dirty_tray',
          anchor: 'dirty_tray',
          text: '⚠ Charola sucia — Retirar',
          cls: 'danger',
          onClick: () => this.actions.onRemoveDirtyTray(),
        });
      }
      if (!snap.hygiene.washCompleted) {
        badges.push({
          key: 'wash',
          anchor: 'wash',
          text: '🧼 Lavado NOM-251',
          cls: 'warn',
          onClick: () => this.openSheet('wash'),
        });
      }
      if (snap.vitrine.isOpen) {
        badges.push({
          key: 'vitrine',
          anchor: 'vitrine',
          text: '🔒 Cerrar vitrina',
          cls: 'warn',
          onClick: () => this.actions.onToggleVitrine(false),
        });
      }
    } else if (snap.phase === 'servicio') {
      if (snap.trayPieceIds.length > 0) {
        badges.push({
          key: 'tray_spacing',
          anchor: 'clean_tray',
          text: snap.traySpacing.valid ? '3 cm ✓' : '⚠ Gap < 3 cm',
          cls: snap.traySpacing.valid ? 'ok' : 'danger',
          onClick: () => {
            if (!snap.traySpacing.valid) this.actions.onAutoSpaceTray();
          },
        });
      }

      for (const slot of snap.ovenSlots) {
        if (slot.completed) continue;
        const rem = Math.max(0, Math.ceil(slot.targetPoeS - slot.poeElapsedS));
        if (slot.equipment === 'tostador' && slot.min3AlertTriggered && !slot.min3Watched) {
          badges.push({
            key: `oven_${slot.id}`,
            anchor: 'oven_toaster',
            text: '⚠ Min 3 — Vigilar puntas',
            cls: 'warn',
            onClick: () => this.actions.onWatchToaster(slot.id),
          });
        } else {
          const anchor =
            slot.equipment === 'conveccion'
              ? 'oven_convection'
              : slot.equipment === 'horno_rapido'
                ? 'oven_rapid'
                : slot.equipment === 'tostador'
                  ? 'oven_toaster'
                  : 'microwave';
          badges.push({
            key: `oven_${slot.id}`,
            anchor,
            text: `🔥 ${formatClock(rem)}`,
            cls: 'ok',
            onClick: () => this.openSheet(anchor as ActiveSheet),
          });
        }
      }

      for (const rslot of snap.rackSlots) {
        if (rslot.completed) continue;
        const rem = Math.max(0, Math.ceil(rslot.targetPoeS - rslot.poeElapsedS));
        badges.push({
          key: `rack_${rslot.pieceId}`,
          anchor: 'rack',
          text: `⏱ Reposo ${formatClock(rem)}`,
          cls: 'ok',
          onClick: () => {},
        });
      }

      // Badge tentador en microondas durante Comanda #2 (siempre visible y clickeable en pantalla)
      const ord2Active = snap.orders.some((o) => o.orderId === 2 && o.status === 'activa');
      if (ord2Active) {
        badges.push({
          key: 'microwave_trap',
          anchor: 'microwave',
          text: '⊘ Atajo 15 s',
          cls: 'danger pulse-trap',
          testId: 'microwave-trap-badge',
          clampVisible: true,
          onClick: () => this.openSheet('microwave'),
        });
      }
    } else if (snap.phase === 'cierre') {
      badges.push({
        key: 'cierre_audit',
        anchor: 'clean_tray',
        text: 'Pieza A (4 min) · Pieza B (18 min >15)',
        cls: 'warn',
        onClick: () => this.openSheet('audit'),
      });
    }

    const w = this.sceneManager.renderer.domElement.clientWidth;
    const h = this.sceneManager.renderer.domElement.clientHeight;
    const activeKeys = new Set<string>();

    for (const b of badges) {
      const pos3 = this.kitchen.anchors.get(b.anchor);
      if (!pos3) continue;
      this.projVec.copy(pos3).project(this.sceneManager.camera);
      if (this.projVec.z > 1) continue;
      let sx = (this.projVec.x * 0.5 + 0.5) * w;
      let sy = (-this.projVec.y * 0.5 + 0.5) * h;
      let text = b.text;

      if (b.clampVisible) {
        const clampedRight = sx > w - 92;
        sx = THREE.MathUtils.clamp(sx, 92, w - 92);
        sy = THREE.MathUtils.clamp(sy, 184, h - 110);
        if (clampedRight) text = `${b.text} →`;
      } else {
        if (sx < 24 || sx > w - 24 || sy < 72 || sy > h - 110) continue;
        // Evitar recorte lateral en pantallas estrechas (390 px) manteniendo el badge dentro del viewport
        sx = THREE.MathUtils.clamp(sx, 86, w - 86);
        // Evitar solape con tarjeta HUD superior izquierda (top < 115px && left < 340px; visual top = sy - 48)
        const estHalfW = Math.min(115, Math.max(72, text.length * 4.5 + 18));
        if (sx - estHalfW < 340 && sy - 48 < 130) {
          sy = 180;
        }
      }

      activeKeys.add(b.key);
      let entry = this.worldBadgeEls.get(b.key);
      if (!entry) {
        const el = document.createElement('button');
        const created = { el, onClick: b.onClick };
        el.addEventListener('click', () => created.onClick());
        if (b.testId) el.dataset.testid = b.testId;
        this.worldBadgesEl.appendChild(el);
        this.worldBadgeEls.set(b.key, created);
        entry = created;
      } else {
        entry.onClick = b.onClick;
      }

      const nextClass = `world-badge ${b.cls}`;
      if (entry.el.className !== nextClass) entry.el.className = nextClass;
      if (entry.el.textContent !== text) entry.el.textContent = text;
      const nextLeft = `${Math.round(sx)}px`;
      const nextTop = `${Math.round(sy)}px`;
      if (entry.el.style.left !== nextLeft) entry.el.style.left = nextLeft;
      if (entry.el.style.top !== nextTop) entry.el.style.top = nextTop;
    }

    for (const [key, entry] of this.worldBadgeEls) {
      if (!activeKeys.has(key)) {
        entry.el.remove();
        this.worldBadgeEls.delete(key);
      }
    }
  }
}

// Re-export para depuración rápida de definiciones
export { ORDER_DEFINITIONS };
