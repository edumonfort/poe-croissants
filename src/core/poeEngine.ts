import {
  ActionResult,
  ActiveOvenSlot,
  ActiveRackSlot,
  AuditState,
  ColdLot,
  ColdLotId,
  ColdStorageState,
  ConvectionConfig,
  CroissantOrigin,
  CroissantPiece,
  DUAL_CLOCK_CONFIG,
  EquipmentConfig,
  EquipmentType,
  FailedRule,
  FeedbackMessage,
  FeedbackSeverity,
  FillingVariant,
  FinalEvaluation,
  GamePhase,
  GEOMETRY_CONSTANTS,
  HygieneState,
  JewelryItem,
  MicrowaveConfig,
  OrderProgress,
  PHASE_TIMINGS,
  POEEngineCallbacks,
  POEGameEvent,
  POEGameEventType,
  POESnapshot,
  PPEItem,
  RapidOvenConfig,
  ScoreBreakdown,
  ToasterConfig,
  ToolMode,
  TrayBounds,
  TrayItemPlacement,
  TraySpacingPair,
  TraySpacingResult,
  UtensilMode,
  VitrineState,
  VitrineTray,
  WasteLogEntry,
  WasteReason,
} from '../types/poe';
import {
  createInitialOrderProgress,
  getOrderDefinition,
  ORDER_DEFINITIONS,
  POE_FEEDBACK_MESSAGES,
} from './orders';

const EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Convierte segundos reales en segundos mostrados en el reloj diegético POE.
 */
export function realToPoeSeconds(
  equipment: EquipmentType | 'rejilla',
  realSeconds: number
): number {
  if (realSeconds <= 0) return 0;
  switch (equipment) {
    case 'conveccion':
      return realSeconds * DUAL_CLOCK_CONFIG.CONVECTION_SCALE;
    case 'tostador':
      return realSeconds * DUAL_CLOCK_CONFIG.TOASTER_SCALE;
    case 'rejilla':
      return realSeconds * DUAL_CLOCK_CONFIG.REST_RACK_SCALE;
    case 'horno_rapido':
      return realSeconds * DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE;
    case 'microondas':
      return realSeconds * DUAL_CLOCK_CONFIG.MICROWAVE_SCALE;
  }
}

/**
 * Convierte segundos POE a segundos reales en juego.
 */
export function poeToRealSeconds(
  equipment: EquipmentType | 'rejilla',
  poeSeconds: number
): number {
  if (poeSeconds <= 0) return 0;
  switch (equipment) {
    case 'conveccion':
      return poeSeconds / DUAL_CLOCK_CONFIG.CONVECTION_SCALE;
    case 'tostador':
      return poeSeconds / DUAL_CLOCK_CONFIG.TOASTER_SCALE;
    case 'rejilla':
      return poeSeconds / DUAL_CLOCK_CONFIG.REST_RACK_SCALE;
    case 'horno_rapido':
      return poeSeconds / DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE;
    case 'microondas':
      return poeSeconds / DUAL_CLOCK_CONFIG.MICROWAVE_SCALE;
  }
}

/**
 * Función geométrica pura que valida la separación superficie-a-superficie (AABB en XZ)
 * entre croissants sobre la charola (0.40 × 0.30 m por defecto) y su margen respecto a los bordes.
 */
export function checkTraySpacing(
  items: readonly TrayItemPlacement[],
  trayBounds?: TrayBounds
): TraySpacingResult {
  const trayW = trayBounds?.width ?? GEOMETRY_CONSTANTS.TRAY_WIDTH_M;
  const trayD = trayBounds?.depth ?? GEOMETRY_CONSTANTS.TRAY_DEPTH_M;
  const centerX = trayBounds?.centerX ?? 0;
  const centerZ = trayBounds?.centerZ ?? 0;
  const edgeMargin =
    trayBounds?.edgeMargin ?? GEOMETRY_CONSTANTS.DEFAULT_TRAY_EDGE_MARGIN_M;
  const requiredGapM = GEOMETRY_CONSTANTS.MIN_TRAY_SPACING_M;

  const minTrayX = centerX - trayW / 2;
  const maxTrayX = centerX + trayW / 2;
  const minTrayZ = centerZ - trayD / 2;
  const maxTrayZ = centerZ + trayD / 2;

  const boxes = items.map((item, idx) => {
    const length = item.length ?? GEOMETRY_CONSTANTS.CROISSANT_LENGTH_M;
    const width = item.width ?? GEOMETRY_CONSTANTS.CROISSANT_WIDTH_M;
    const rot = item.rotationY ?? 0;
    const cos = Math.abs(Math.cos(rot));
    const sin = Math.abs(Math.sin(rot));
    const halfX = (cos * length + sin * width) / 2;
    const halfZ = (sin * length + cos * width) / 2;

    return {
      id: item.id ?? `item_${idx + 1}`,
      x: item.x,
      z: item.z,
      halfX,
      halfZ,
    };
  });

  const edgeViolations: string[] = [];
  const violations: string[] = [];
  let minEdgeClearanceM = Infinity;

  for (const box of boxes) {
    const leftClearance = box.x - box.halfX - minTrayX;
    const rightClearance = maxTrayX - (box.x + box.halfX);
    const topClearance = box.z - box.halfZ - minTrayZ;
    const bottomClearance = maxTrayZ - (box.z + box.halfZ);
    const itemClearance = Math.min(
      leftClearance,
      rightClearance,
      topClearance,
      bottomClearance
    );

    if (itemClearance < minEdgeClearanceM) {
      minEdgeClearanceM = itemClearance;
    }

    if (itemClearance + EPSILON < edgeMargin) {
      edgeViolations.push(box.id);
      if (itemClearance < -EPSILON) {
        violations.push(`Pieza ${box.id} fuera de los límites de la charola.`);
      } else {
        violations.push(
          `Pieza ${box.id} demasiado cerca o tocando el borde de la charola.`
        );
      }
    }
  }

  const pairs: TraySpacingPair[] = [];
  let minGapM = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const dx = Math.abs(a.x - b.x) - (a.halfX + b.halfX);
      const dz = Math.abs(a.z - b.z) - (a.halfZ + b.halfZ);

      let rawGap: number;
      if (dx <= 0 && dz <= 0) {
        rawGap = -Math.min(-dx, -dz);
      } else if (dx > 0 && dz > 0) {
        rawGap = Math.hypot(dx, dz);
      } else {
        rawGap = Math.max(dx, dz);
      }

      const gapM = roundTo(rawGap, 6);
      const pairValid = gapM + EPSILON >= requiredGapM;
      pairs.push({
        aId: a.id,
        bId: b.id,
        gapM,
        valid: pairValid,
      });

      if (gapM < minGapM) {
        minGapM = gapM;
      }

      if (!pairValid) {
        if (gapM < 0) {
          violations.push(
            `Superposición entre ${a.id} y ${b.id} (${(gapM * 100).toFixed(1)} cm).`
          );
        } else {
          violations.push(
            `${POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE} entre ${a.id} y ${b.id} (${(gapM * 100).toFixed(1)} cm).`
          );
        }
      }
    }
  }

  if (boxes.length === 0) {
    minEdgeClearanceM = trayW / 2;
  }

  const valid = violations.length === 0;
  const message = valid
    ? POE_FEEDBACK_MESSAGES.SPACING_OK
    : violations[0] ?? POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE;

  return {
    valid,
    minGapM: minGapM === Infinity ? Infinity : roundTo(minGapM, 6),
    minEdgeClearanceM: roundTo(minEdgeClearanceM, 6),
    requiredGapM,
    requiredEdgeMarginM: edgeMargin,
    pairs,
    edgeViolations,
    violations,
    message,
  };
}

export type POEEventListener = (event: POEGameEvent) => void;

export class POEEngine {
  private phase: GamePhase = 'apertura';
  private elapsedS = 0;
  private phaseElapsedS = 0;
  private phase1StartTimeS: number | null = null;
  private overtimeActive = false;
  private overtimeElapsedS = 0;
  private aperturaOvertimeWarned = false;
  private activeToolMode: ToolMode = 'tocar';

  private hygiene: HygieneState;
  private vitrine: VitrineState;
  private coldStorage: ColdStorageState;
  private pieces: Map<string, CroissantPiece> = new Map();
  private ovenSlots: ActiveOvenSlot[] = [];
  private rackSlots: ActiveRackSlot[] = [];
  private orders: OrderProgress[] = createInitialOrderProgress();
  private wasteLog: WasteLogEntry[] = [];
  private audit: AuditState;
  private microwaveViolations = 0;
  private lastFeedback: FeedbackMessage | null = null;

  private nextPieceSeq = 1;
  private nextSlotSeq = 1;
  private nextFeedbackSeq = 1;
  private nextWasteSeq = 1;
  private vitrineWarningIssuedForCurrentOpen = false;
  private callbacks: POEEngineCallbacks;
  private listeners: Map<POEGameEventType | '*', Set<POEEventListener>> = new Map();

  constructor(callbacks: POEEngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.hygiene = this.createInitialHygieneState();
    this.vitrine = this.createInitialVitrineState();
    this.coldStorage = this.createInitialColdStorageState();
    this.audit = this.createInitialAuditState();
  }

  private createInitialHygieneState(): HygieneState {
    return {
      jewelryRemoved: {
        reloj: false,
        anillo: false,
        pulsera: false,
      },
      cofiaEquipped: false,
      cubrebocasEquipped: false,
      uniformeLimpioConfirmed: false,
      washProgress: 0,
      washCompleted: false,
      hygieneClean: false,
      dirtyTrayRemoved: false,
      cleanTrayApproved: false,
      cleanRackApproved: false,
      utensilEquipped: 'mano_desnuda',
      glovesDirtyAfterInterruption: false,
      glovesDiscarded: false,
      interruptionTriggered: false,
      interruptionResolved: false,
      interruptionStartedAtS: null,
      bareHandAttempts: 0,
      prematureWashReleases: 0,
      interruptionViolations: 0,
      aperturaCompleted: false,
      aperturaAssistedFallback: false,
    };
  }

  private createInitialVitrineState(): VitrineState {
    return {
      isOpen: true, // En Fase 0 aparece entreabierta y debe cerrarse
      openDurationS: 0,
      ambientTempC: 21,
      closedInitiallyInApertura: false,
      airCurrentWarnings: 0,
      stock: {
        fresco: 10,
        dia_anterior: 4,
      },
    };
  }

  private createInitialColdStorageState(): ColdStorageState {
    return {
      fridgeTempC: 2,
      freezerTempC: -18,
      fridgeDoorOpen: false,
      freezerDoorOpen: false,
      lots: {
        LOTE_A: {
          id: 'LOTE_A',
          label: 'Lote A (Entrada 07:00)',
          zone: 'refrigeracion_0_4',
          entryOrder: 1,
          timestampLabel: '07:00',
          count: 4,
          temperatureC: 2,
        },
        LOTE_B: {
          id: 'LOTE_B',
          label: 'Lote B (Entrada 10:00)',
          zone: 'refrigeracion_0_4',
          entryOrder: 2,
          timestampLabel: '10:00',
          count: 4,
          temperatureC: 2,
        },
        LOTE_C1: {
          id: 'LOTE_C1',
          label: 'Lote C-1 (Día 1)',
          zone: 'congelacion_m18',
          entryOrder: 1,
          timestampLabel: 'Día 1',
          count: 4,
          temperatureC: -18,
        },
        LOTE_C2: {
          id: 'LOTE_C2',
          label: 'Lote C-2 (Día 2)',
          zone: 'congelacion_m18',
          entryOrder: 2,
          timestampLabel: 'Día 2',
          count: 4,
          temperatureC: -18,
        },
      },
      pepsExtractedCorrectly: false,
      pepsRotatedCorrectly: false,
      pepsErrors: 0,
    };
  }

  private createInitialAuditState(): AuditState {
    return {
      piezaAApproved: false,
      piezaBWasteLogged: false,
      doubleReheatAttempted: false,
      interactiveElapsedS: 0,
      summaryElapsedS: 0,
      summaryStarted: false,
    };
  }

  public on(event: POEGameEventType | '*', listener: POEEventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => this.off(event, listener);
  }

  public off(event: POEGameEventType | '*', listener: POEEventListener): void {
    this.listeners.get(event)?.delete(listener);
  }

  private emitEvent(
    type: POEGameEventType,
    payload?: Record<string, unknown>
  ): void {
    const event: POEGameEvent = {
      type,
      timestampS: roundTo(this.elapsedS, 3),
      payload,
    };
    this.listeners.get(type)?.forEach((fn) => fn(event));
    this.listeners.get('*')?.forEach((fn) => fn(event));
    this.callbacks.onEvent?.(event);
  }

  private emitFeedback(
    severity: FeedbackSeverity,
    code: string,
    message: string
  ): void {
    const fb: FeedbackMessage = {
      id: `fb_${this.nextFeedbackSeq++}`,
      severity,
      code,
      message,
      timestampS: roundTo(this.elapsedS, 3),
    };
    this.lastFeedback = fb;
    this.callbacks.onFeedback?.(fb);
  }

  private notifyStateChange(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private fail(
    code: string,
    message: string,
    severity: FeedbackSeverity = 'error'
  ): ActionResult<never> {
    this.emitFeedback(severity, code, message);
    this.notifyStateChange();
    return { ok: false, code, message };
  }

  private succeed<T = undefined>(
    code: string,
    message: string,
    data?: T,
    severity: FeedbackSeverity = 'success'
  ): ActionResult<T> {
    this.emitFeedback(severity, code, message);
    this.notifyStateChange();
    return { ok: true, code, message, data };
  }

  public setToolMode(mode: ToolMode): ActionResult<ToolMode> {
    this.activeToolMode = mode;
    this.notifyStateChange();
    return {
      ok: true,
      code: 'TOOL_MODE_SET',
      message: `Modo activo: ${mode}`,
      data: mode,
    };
  }

  // =========================================================================
  // FASE 0 — APERTURA NOM-251
  // =========================================================================

  public removeJewelry(item: JewelryItem): ActionResult {
    this.hygiene.jewelryRemoved[item] = true;
    const res = this.succeed(
      'JEWELRY_REMOVED',
      `Accesorio retirado al casillero: ${item}.`
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public equipPPE(item: PPEItem): ActionResult {
    if (item === 'cofia') {
      this.hygiene.cofiaEquipped = true;
    } else {
      this.hygiene.cubrebocasEquipped = true;
    }
    const res = this.succeed('PPE_EQUIPPED', `Equipado correctamente: ${item}.`);
    this.checkAutoAperturaCompletion();
    return res;
  }

  public confirmUniformClean(): ActionResult {
    this.hygiene.uniformeLimpioConfirmed = true;
    const res = this.succeed(
      'UNIFORM_CONFIRMED',
      'Uniforme limpio confirmado (NOM-251).'
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public scrubHands(deltaPct: number): ActionResult<number> {
    if (!Number.isFinite(deltaPct) || deltaPct <= 0) {
      return this.fail('INVALID_SCRUB', 'Movimiento de lavado inválido.', 'warning');
    }

    if (
      this.hygiene.utensilEquipped === 'guantes' &&
      this.hygiene.glovesDirtyAfterInterruption
    ) {
      this.hygiene.interruptionViolations++;
      return this.fail(
        'WASH_WITH_GLOVES_BLOCKED',
        POE_FEEDBACK_MESSAGES.WASH_WITH_GLOVES_BLOCKED
      );
    }

    this.hygiene.washProgress = clamp(this.hygiene.washProgress + deltaPct, 0, 100);
    if (this.hygiene.washProgress >= 100) {
      this.hygiene.washCompleted = true;
      this.hygiene.hygieneClean = true;

      if (
        this.hygiene.interruptionTriggered &&
        !this.hygiene.interruptionResolved &&
        this.hygiene.utensilEquipped === 'pinzas'
      ) {
        this.hygiene.interruptionResolved = true;
        this.emitEvent('interruption_resolved', { method: 'pinzas_relavado' });
      }

      const res = this.succeed(
        'WASH_COMPLETE',
        'Lavado clínico hasta antebrazos completado (100% NOM-251 ✓).',
        100
      );
      this.checkAutoAperturaCompletion();
      return res;
    }

    const zone = this.hygiene.washProgress < 50 ? 'palmas/dedos' : 'antebrazos';
    this.emitFeedback(
      'info',
      'WASH_IN_PROGRESS',
      `Lavando ${zone}: ${Math.round(this.hygiene.washProgress)}%`
    );
    this.notifyStateChange();
    return {
      ok: true,
      code: 'WASH_IN_PROGRESS',
      message: `Progreso lavado: ${Math.round(this.hygiene.washProgress)}%`,
      data: this.hygiene.washProgress,
    };
  }

  public releaseWash(): ActionResult<number> {
    if (this.hygiene.washCompleted && this.hygiene.washProgress >= 100) {
      return {
        ok: true,
        code: 'WASH_ALREADY_COMPLETE',
        message: 'Lavado clínico completo.',
        data: 100,
      };
    }

    this.hygiene.prematureWashReleases++;
    this.hygiene.washProgress = 0;
    this.hygiene.washCompleted = false;
    this.hygiene.hygieneClean = false;
    return this.fail(
      'WASH_INCOMPLETE',
      POE_FEEDBACK_MESSAGES.WASH_INCOMPLETE,
      'warning'
    );
  }

  public removeDirtyTray(): ActionResult {
    this.hygiene.dirtyTrayRemoved = true;
    const res = this.succeed(
      'DIRTY_TRAY_REMOVED',
      'Charola con residuos quemados y grasa retirada a lavado.'
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public approveCleanSurfaces(
    target: 'charola' | 'rejilla' | 'ambas' = 'ambas'
  ): ActionResult {
    if (target === 'charola' || target === 'ambas') {
      this.hygiene.cleanTrayApproved = true;
    }
    if (target === 'rejilla' || target === 'ambas') {
      this.hygiene.cleanRackApproved = true;
    }
    const res = this.succeed(
      'CLEAN_SURFACES_APPROVED',
      'Superficies limpias verificadas (papel encerado y rejilla).'
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public discardUsedGloves(): ActionResult {
    if (this.hygiene.utensilEquipped !== 'guantes') {
      return this.fail(
        'NO_GLOVES_TO_DISCARD',
        'No tienes guantes desechables puestos.',
        'warning'
      );
    }
    this.hygiene.utensilEquipped = 'mano_desnuda';
    this.hygiene.glovesDirtyAfterInterruption = false;
    this.hygiene.glovesDiscarded = true;
    return this.succeed(
      'GLOVES_DISCARDED',
      'Guantes usados desechados en cubo. Realiza ahora el lavado clínico hasta antebrazos.'
    );
  }

  public equipUtensil(utensil: Exclude<UtensilMode, 'mano_desnuda'>): ActionResult {
    if (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved) {
      if (this.hygiene.glovesDirtyAfterInterruption && !this.hygiene.glovesDiscarded) {
        this.hygiene.interruptionViolations++;
        return this.fail(
          'MUST_DISCARD_GLOVES_FIRST',
          'NOM-251: Primero desecha los guantes usados antes de lavarte y colocar un par nuevo.'
        );
      }
      if (!this.hygiene.hygieneClean || !this.hygiene.washCompleted) {
        this.hygiene.interruptionViolations++;
        return this.fail(
          'INTERRUPTION_REWASH_REQUIRED',
          POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
        );
      }
    }

    this.hygiene.utensilEquipped = utensil;
    if (
      this.hygiene.interruptionTriggered &&
      !this.hygiene.interruptionResolved &&
      this.hygiene.hygieneClean
    ) {
      this.hygiene.interruptionResolved = true;
      this.emitEvent('interruption_resolved', {
        method: utensil === 'guantes' ? 'guantes_nuevos' : 'pinzas_relavado',
      });
    }

    const res = this.succeed(
      'UTENSIL_EQUIPPED',
      utensil === 'pinzas'
        ? 'Pinzas de acero inoxidable desinfectadas equipadas.'
        : 'Guantes desechables de grado alimenticio colocados.'
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public openVitrine(): ActionResult {
    this.vitrine.isOpen = true;
    this.vitrine.openDurationS = 0;
    this.vitrineWarningIssuedForCurrentOpen = false;
    this.notifyStateChange();
    return {
      ok: true,
      code: 'VITRINE_OPENED',
      message: 'Puerta de vitrina seca abierta.',
    };
  }

  public closeVitrine(): ActionResult {
    this.vitrine.isOpen = false;
    this.vitrine.openDurationS = 0;
    this.vitrineWarningIssuedForCurrentOpen = false;
    if (this.phase === 'apertura') {
      this.vitrine.closedInitiallyInApertura = true;
    }
    const res = this.succeed(
      'VITRINE_CLOSED',
      'Vitrina seca cerrada y protegida de corrientes de aire.'
    );
    this.checkAutoAperturaCompletion();
    return res;
  }

  public getMissingAperturaSteps(): string[] {
    const missing: string[] = [];
    if (!this.hygiene.jewelryRemoved.reloj) missing.push('retirar reloj');
    if (!this.hygiene.jewelryRemoved.anillo) missing.push('retirar anillo');
    if (!this.hygiene.jewelryRemoved.pulsera) missing.push('retirar pulsera');
    if (!this.hygiene.cofiaEquipped) missing.push('equipar cofia');
    if (!this.hygiene.cubrebocasEquipped) missing.push('equipar cubrebocas');
    if (!this.hygiene.uniformeLimpioConfirmed) missing.push('confirmar uniforme limpio');
    if (!this.hygiene.washCompleted || !this.hygiene.hygieneClean) {
      missing.push('completar lavado clínico hasta antebrazos');
    }
    if (!this.hygiene.dirtyTrayRemoved) missing.push('retirar charola sucia');
    if (!this.hygiene.cleanTrayApproved) missing.push('aprobar charola limpia');
    if (!this.hygiene.cleanRackApproved) missing.push('aprobar rejilla limpia');
    if (this.hygiene.utensilEquipped === 'mano_desnuda') {
      missing.push('equipar pinzas o guantes');
    }
    if (this.vitrine.isOpen) missing.push('cerrar vitrina seca');
    return missing;
  }

  public isAperturaReady(): boolean {
    return this.getMissingAperturaSteps().length === 0;
  }

  public canStartShiftManually(): boolean {
    return (
      this.phase === 'apertura' &&
      this.elapsedS >= PHASE_TIMINGS.APERTURA_EARLY_START_S &&
      this.isAperturaReady()
    );
  }

  public startShift(): ActionResult {
    if (this.phase !== 'apertura') {
      return this.fail(
        'NOT_IN_APERTURA',
        'El turno ya ha iniciado.',
        'warning'
      );
    }

    const missing = this.getMissingAperturaSteps();
    if (missing.length > 0) {
      return this.fail(
        'APERTURA_INCOMPLETE',
        `${POE_FEEDBACK_MESSAGES.APERTURA_INCOMPLETE} Falta: ${missing.join(', ')}.`
      );
    }

    if (this.elapsedS + EPSILON < PHASE_TIMINGS.APERTURA_EARLY_START_S) {
      return this.fail(
        'EARLY_START_LOCKED',
        `El botón "Iniciar Turno" se habilita a los ${PHASE_TIMINGS.APERTURA_EARLY_START_S} s.`,
        'warning'
      );
    }

    this.transitionToServicio(false);
    return this.succeed('SHIFT_STARTED', 'Turno matinal iniciado (Fase 1).');
  }

  private checkAutoAperturaCompletion(): void {
    if (
      this.phase === 'apertura' &&
      this.elapsedS + EPSILON >= PHASE_TIMINGS.APERTURA_DURATION_S &&
      this.isAperturaReady()
    ) {
      this.transitionToServicio(false);
    }
  }

  private transitionToServicio(assistedFallback: boolean): void {
    if (this.phase !== 'apertura') return;
    this.hygiene.aperturaCompleted = !assistedFallback && this.isAperturaReady();
    this.hygiene.aperturaAssistedFallback = assistedFallback;

    if (assistedFallback) {
      // Garantiza estación operable tras tope asistido de 60 s sin otorgar los 100 pts
      this.hygiene.jewelryRemoved = { reloj: true, anillo: true, pulsera: true };
      this.hygiene.cofiaEquipped = true;
      this.hygiene.cubrebocasEquipped = true;
      this.hygiene.uniformeLimpioConfirmed = true;
      this.hygiene.washProgress = 100;
      this.hygiene.washCompleted = true;
      this.hygiene.hygieneClean = true;
      this.hygiene.dirtyTrayRemoved = true;
      this.hygiene.cleanTrayApproved = true;
      this.hygiene.cleanRackApproved = true;
      if (this.hygiene.utensilEquipped === 'mano_desnuda') {
        this.hygiene.utensilEquipped = 'pinzas';
      }
      this.vitrine.isOpen = false;
      this.vitrine.openDurationS = 0;
    }

    this.phase = 'servicio';
    this.phase1StartTimeS = this.elapsedS;
    this.phaseElapsedS = 0;
    this.emitEvent('phase_changed', {
      from: 'apertura',
      to: 'servicio',
      assistedFallback,
    });
    this.activateArrivedOrders();
    this.notifyStateChange();
  }

  // =========================================================================
  // GUARDA DE HIGIENE / INTERACCIÓN CON ALIMENTOS
  // =========================================================================

  private checkFoodHandlingAllowed(): ActionResult<never> | null {
    if (this.phase === 'apertura') {
      return this.fail(
        'APERTURA_REQUIRED',
        POE_FEEDBACK_MESSAGES.APERTURA_INCOMPLETE
      );
    }

    if (!this.hygiene.hygieneClean) {
      this.hygiene.interruptionViolations++;
      return this.fail(
        'INTERRUPTION_BLOCKED',
        POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
      );
    }

    if (this.hygiene.utensilEquipped === 'mano_desnuda') {
      this.hygiene.bareHandAttempts++;
      this.emitEvent('bare_hand_blocked', {
        attempts: this.hygiene.bareHandAttempts,
      });
      return this.fail('BARE_HANDS_BLOCKED', POE_FEEDBACK_MESSAGES.BARE_HANDS);
    }

    if (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved) {
      this.hygiene.interruptionViolations++;
      return this.fail(
        'INTERRUPTION_BLOCKED',
        POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
      );
    }

    return null;
  }

  private getOrderProgress(orderId: number): OrderProgress | undefined {
    return this.orders.find((o) => o.orderId === orderId);
  }

  private recordOrderError(
    orderId: number | null,
    message: string,
    penaltyPts: number
  ): void {
    if (orderId === null) return;
    const progress = this.getOrderProgress(orderId);
    if (!progress) return;
    progress.errors.push(message);
    progress.penaltyPoints += penaltyPts;
  }

  private createPiece(
    origin: CroissantOrigin,
    orderId: number | null,
    coldLotId: ColdLotId | null
  ): CroissantPiece {
    const id = `croissant_${this.nextPieceSeq++}`;
    const piece: CroissantPiece = {
      id,
      orderId,
      origin,
      coldLotId,
      fillingType: 'ninguno',
      fillingVariant: 'ninguno',
      cutStyle: 'entero',
      cutAngleDeg: null,
      atomizerSprays: 0,
      wetness: 0,
      location: origin === 'refrigerado' ? 'refrigeracion' : 'vitrina',
      trayPosition: null,
      bakeHistory: [],
      cumulativePoeBakeS: 0,
      hasCompletedThermalCycle: false,
      restedOnRack: false,
      restProgressPoeS: 0,
      rapidWarmCenterChecked: false,
      coldFillingAdded: false,
      probeMeasured: false,
      internalTempC: origin === 'refrigerado' ? 2 : origin === 'congelado' ? -18 : 21,
      toasterWatchedAtMin3: false,
      burntTips: false,
      soggy: false,
      dry: false,
      shelfLifeMinutes: 0,
      qualityState: 'crudo',
      isPhase2AuditPiece: false,
      auditId: null,
      inspectedBase: false,
    };
    this.pieces.set(id, piece);
    return piece;
  }

  // =========================================================================
  // BLOQUE 2 — VITRINA SECA Y CADENA DE FRÍO PEPS
  // =========================================================================

  public extractFromVitrine(
    tray: VitrineTray,
    orderId: number | null = null
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const origin: CroissantOrigin =
      tray === 'superior_fresco' ? 'fresco' : 'dia_anterior';

    if (this.vitrine.stock[origin] <= 0) {
      return this.fail(
        'VITRINE_OUT_OF_STOCK',
        `Sin stock en bandeja ${origin === 'fresco' ? 'Fresco del día' : 'Día anterior'}.`
      );
    }

    this.vitrine.stock[origin]--;
    const piece = this.createPiece(origin, orderId, null);
    piece.location = 'charola';

    if (orderId !== null) {
      const def = getOrderDefinition(orderId);
      if (def.origin !== origin) {
        this.recordOrderError(
          orderId,
          `Origen incorrecto: la Comanda #${orderId} requiere "${def.origin}".`,
          25
        );
      }
    }

    return this.succeed(
      'EXTRACTED_VITRINE',
      `Croissant extraído de vitrina (${origin === 'fresco' ? 'Fresco del día' : 'Día anterior'}).`,
      piece
    );
  }

  public extractFromColdStorage(
    lotId: ColdLotId,
    orderId: number | null = null
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const lot = this.coldStorage.lots[lotId];
    if (!lot || lot.count <= 0) {
      return this.fail('LOT_EMPTY', `El lote ${lotId} no tiene piezas disponibles.`);
    }

    if (lot.zone === 'congelacion_m18') {
      this.coldStorage.pepsErrors++;
      this.recordOrderError(
        orderId,
        'No se hornea directo desde -18 °C; rota primero a refrigeración (0–4 °C).',
        25
      );
      return this.fail(
        'FREEZER_DIRECT_BAKE_BLOCKED',
        'Cadena de frío: los lotes a -18 °C deben rotarse primero a refrigeración (0–4 °C) según PEPS; no se hornean directo desde congelación.'
      );
    }

    // Validación PEPS en refrigeración 0–4 °C
    const olderAvailable = Object.values(this.coldStorage.lots).some(
      (other) =>
        other.zone === 'refrigeracion_0_4' &&
        other.count > 0 &&
        other.entryOrder < lot.entryOrder
    );

    lot.count--;
    const piece = this.createPiece('refrigerado', orderId, lot.id);
    piece.location = 'charola';

    if (olderAvailable) {
      this.coldStorage.pepsErrors++;
      this.recordOrderError(
        orderId,
        `Error PEPS: se extrajo ${lot.label} teniendo un lote más antiguo disponible.`,
        25
      );
      return this.succeed(
        'EXTRACTED_COLD_PEPS_ERROR',
        `Advertencia PEPS: debes extraer primero el lote más antiguo (Lote A 07:00).`,
        piece,
        'warning'
      );
    }

    this.coldStorage.pepsExtractedCorrectly = true;
    return this.succeed(
      'EXTRACTED_COLD_PEPS_OK',
      `Extraído correctamente por PEPS: ${lot.label} (0–4 °C).`,
      piece
    );
  }

  public rotateFreezerLotToFridge(
    lotId: 'LOTE_C1' | 'LOTE_C2'
  ): ActionResult<ColdLot> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const lot = this.coldStorage.lots[lotId];
    if (lot.zone !== 'congelacion_m18') {
      return this.fail(
        'LOT_ALREADY_IN_FRIDGE',
        `${lot.label} ya se encuentra en refrigeración (0–4 °C).`,
        'warning'
      );
    }

    const olderFreezerAvailable = Object.values(this.coldStorage.lots).some(
      (other) =>
        other.zone === 'congelacion_m18' &&
        other.count > 0 &&
        other.entryOrder < lot.entryOrder
    );

    lot.zone = 'refrigeracion_0_4';
    lot.temperatureC = this.coldStorage.fridgeTempC;
    lot.entryOrder = 3;

    if (olderFreezerAvailable) {
      this.coldStorage.pepsErrors++;
      this.recordOrderError(
        5,
        `Error PEPS en congelación (-18 °C): se rotó ${lot.label} antes que Lote C-1 (Día 1).`,
        20
      );
      return this.succeed(
        'ROTATED_PEPS_ERROR',
        `Advertencia PEPS (-18 °C): debiste rotar primero el Lote C-1 (Día 1).`,
        lot,
        'warning'
      );
    }

    this.coldStorage.pepsRotatedCorrectly = true;
    return this.succeed(
      'ROTATED_PEPS_OK',
      `Rotación PEPS completada: ${lot.label} movido de -18 °C a refrigeración 0–4 °C.`,
      lot
    );
  }

  // =========================================================================
  // BLOQUE 3 Y 4 — CHAROLA, SEPARACIÓN, ATOMIZADOR, CORTE Y RELLENOS
  // =========================================================================

  private getTrayPieces(): CroissantPiece[] {
    return Array.from(this.pieces.values()).filter(
      (p) => p.location === 'charola' && p.trayPosition !== null
    );
  }

  public placeOnTray(
    pieceId: string,
    placement: { x: number; z: number; rotationY?: number },
    options: { force?: boolean; trayBounds?: TrayBounds } = {}
  ): ActionResult<TraySpacingResult> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    const candidatePlacement: TrayItemPlacement = {
      id: piece.id,
      x: placement.x,
      z: placement.z,
      rotationY: placement.rotationY ?? 0,
    };

    const otherTrayPlacements: TrayItemPlacement[] = this.getTrayPieces()
      .filter((p) => p.id !== piece.id && p.trayPosition !== null)
      .map((p) => ({
        id: p.id,
        x: p.trayPosition!.x,
        z: p.trayPosition!.z,
        rotationY: p.trayPosition!.rotationY ?? 0,
      }));

    const spacing = checkTraySpacing(
      [...otherTrayPlacements, candidatePlacement],
      options.trayBounds
    );

    if (!spacing.valid && !options.force) {
      this.emitFeedback('warning', 'SPACING_TOO_CLOSE', spacing.message);
      this.notifyStateChange();
      return {
        ok: false,
        code: 'SPACING_TOO_CLOSE',
        message: spacing.message,
        data: spacing,
      };
    }

    piece.location = 'charola';
    piece.trayPosition = candidatePlacement;
    if (!spacing.valid) {
      this.recordOrderError(piece.orderId, spacing.message, 25);
      return this.succeed(
        'TRAY_PLACED_INVALID_SPACING',
        spacing.message,
        spacing,
        'warning'
      );
    }

    return this.succeed('TRAY_PLACED_OK', spacing.message, spacing);
  }

  public removeFromTray(pieceId: string): ActionResult {
    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }
    piece.trayPosition = null;
    this.notifyStateChange();
    return {
      ok: true,
      code: 'TRAY_REMOVED',
      message: 'Pieza retirada de la charola.',
    };
  }

  public sprayPiece(pieceId: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    if (piece.hasCompletedThermalCycle || piece.qualityState !== 'crudo') {
      this.recordOrderError(
        piece.orderId,
        POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET,
        10
      );
      return this.fail(
        'ATOMIZER_ALREADY_BAKED',
        POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET,
        'warning'
      );
    }

    if (piece.origin !== 'dia_anterior') {
      this.recordOrderError(
        piece.orderId,
        POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET,
        10
      );
      return this.fail(
        'ATOMIZER_WRONG_ORIGIN',
        POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET,
        'warning'
      );
    }

    piece.atomizerSprays++;
    piece.wetness = clamp(piece.atomizerSprays * 0.45, 0, 1);

    if (piece.atomizerSprays >= 3) {
      this.recordOrderError(
        piece.orderId,
        POE_FEEDBACK_MESSAGES.ATOMIZER_EXCESS,
        15
      );
      return this.succeed(
        'ATOMIZER_EXCESS',
        POE_FEEDBACK_MESSAGES.ATOMIZER_EXCESS,
        piece,
        'warning'
      );
    }

    return this.succeed(
      'ATOMIZER_OK',
      `Atomizado ligero aplicado (${piece.atomizerSprays}/2 pulsaciones).`,
      piece
    );
  }

  public cutPiece(
    pieceId: string,
    tool: 'cuchillo_sierra' | 'otro',
    angleDeg: number
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    if (tool !== 'cuchillo_sierra') {
      this.recordOrderError(
        piece.orderId,
        'Herramienta de corte incorrecta: usar cuchillo de sierra.',
        15
      );
      return this.fail(
        'WRONG_KNIFE',
        'Usa el cuchillo de sierra para realizar el corte longitudinal.'
      );
    }

    if (Math.abs(angleDeg) > GEOMETRY_CONSTANTS.CUT_ANGLE_TOLERANCE_DEG) {
      this.recordOrderError(
        piece.orderId,
        `Ángulo de corte fuera de tolerancia (${angleDeg}° > ±20°).`,
        15
      );
      return this.fail(
        'CUT_ANGLE_OUT_OF_TOLERANCE',
        'El corte debe ser longitudinal con cuchillo de sierra (tolerancia ±20°).'
      );
    }

    piece.cutStyle = 'cortado_longitudinal';
    piece.cutAngleDeg = angleDeg;
    piece.location = 'tabla_corte';
    return this.succeed(
      'CUT_LONGITUDINAL_OK',
      'Corte longitudinal con cuchillo de sierra completado (interior alveolado visible).',
      piece
    );
  }

  public addFilling(
    pieceId: string,
    filling: Exclude<FillingVariant, 'ninguno'>
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    const isColdFilling = filling === 'jamon_queso' || filling === 'ensalada';
    if (isColdFilling) {
      if (!piece.hasCompletedThermalCycle) {
        this.recordOrderError(
          piece.orderId,
          POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN,
          25
        );
        return this.fail(
          'COLD_FILLING_BEFORE_BAKE_BLOCKED',
          POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN
        );
      }

      piece.fillingType = 'frio';
      piece.fillingVariant = filling;
      piece.coldFillingAdded = true;
      return this.succeed(
        'COLD_FILLING_ADDED',
        `Relleno frío (${filling}) agregado desde 0–4 °C inmediatamente antes de emplatar.`,
        piece
      );
    }

    // Relleno fundente (queso_gratinar, chocolate, almendra) antes de hornear
    piece.fillingType = 'fundente';
    piece.fillingVariant = filling;
    return this.succeed(
      'MELTING_FILLING_ADDED',
      `Relleno fundente (${filling}) preparado en pieza ${piece.cutStyle === 'entero' ? 'completa' : 'abierta'}.`,
      piece
    );
  }

  // =========================================================================
  // BLOQUE 3 & 4 — HORNOS, MICROONDAS TRAMPA, REJILLA Y SONDA
  // =========================================================================

  public startBake(
    equipmentConfig: EquipmentConfig,
    pieceIds: string[]
  ): ActionResult<ActiveOvenSlot> {
    if (pieceIds.length === 0) {
      return this.fail('NO_PIECES', 'Selecciona al menos un croissant para hornear.');
    }

    const pieces = pieceIds.map((id) => this.pieces.get(id)).filter((p): p is CroissantPiece => Boolean(p));
    if (pieces.length !== pieceIds.length) {
      return this.fail('PIECE_NOT_FOUND', 'Alguna de las piezas seleccionadas no existe.');
    }

    // Bloqueo obligatorio de doble recalentamiento y piezas > 15 min (Fase 2 o servicio)
    for (const piece of pieces) {
      const isAuditOver15 = piece.auditId === 'pieza_b' || piece.shelfLifeMinutes > PHASE_TIMINGS.MAX_SHELF_LIFE_MINUTES;
      const isIncompleteMeltingBake =
        piece.qualityState === 'coccion_incompleta' && !piece.hasCompletedThermalCycle;

      if (isAuditOver15 || (piece.hasCompletedThermalCycle && !isIncompleteMeltingBake)) {
        if (isAuditOver15) {
          this.audit.doubleReheatAttempted = true;
        }
        this.emitEvent('double_reheat_blocked', {
          pieceId: piece.id,
          equipment: equipmentConfig.equipment,
        });
        return this.fail(
          'DOUBLE_REHEAT_BLOCKED',
          POE_FEEDBACK_MESSAGES.DOUBLE_REHEAT_BLOCKED
        );
      }
    }

    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    // Bloquear rellenos fríos dentro de cualquier horno (Comanda #6)
    for (const piece of pieces) {
      if (piece.fillingType === 'frio' || piece.coldFillingAdded) {
        this.recordOrderError(
          piece.orderId,
          POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN,
          30
        );
        return this.fail(
          'COLD_FILLING_IN_OVEN',
          POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN
        );
      }

      if (piece.orderId === 6 && piece.cutStyle !== 'cortado_longitudinal') {
        this.recordOrderError(
          piece.orderId,
          POE_FEEDBACK_MESSAGES.COLD_FILLING_CUT_REQUIRED,
          20
        );
        return this.fail(
          'COLD_FILLING_CUT_REQUIRED',
          POE_FEEDBACK_MESSAGES.COLD_FILLING_CUT_REQUIRED
        );
      }
    }

    const equipment = equipmentConfig.equipment;

    // Validación trampa de microondas convencional
    if (equipment === 'microondas') {
      const targetPoeS =
        equipmentConfig.params?.poeDurationS ?? DUAL_CLOCK_CONFIG.MICROWAVE_POE_S;
      const targetRealS = poeToRealSeconds('microondas', targetPoeS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'microondas',
        pieceIds: [...pieceIds],
        config: { poeDurationS: targetPoeS },
        targetPoeS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.MICROWAVE_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
        traySpacingValid: true,
      };
      for (const piece of pieces) {
        piece.location = 'horno';
        piece.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed(
        'MICROWAVE_STARTED',
        'Microondas convencional iniciado (00:15 POE)...',
        slot,
        'warning'
      );
    }

    // Validaciones específicas por equipo autorizado
    if (equipment === 'horno_rapido') {
      for (const piece of pieces) {
        if (piece.origin === 'refrigerado' || piece.origin === 'congelado') {
          this.recordOrderError(
            piece.orderId,
            POE_FEEDBACK_MESSAGES.RAPID_OVEN_COLD_BLOCKED,
            25
          );
          return this.fail(
            'RAPID_OVEN_COLD_BLOCKED',
            POE_FEEDBACK_MESSAGES.RAPID_OVEN_COLD_BLOCKED
          );
        }
      }

      const raw = equipmentConfig.params;
      const params: RapidOvenConfig = raw.presetPanaderia
        ? {
            presetPanaderia: true,
            temperatureC: 180,
            microwavePct: 20,
            hotAirPct: 60,
            poeDurationS: raw.poeDurationS || DUAL_CLOCK_CONFIG.RAPID_OVEN_POE_S,
          }
        : raw;

      const configValid =
        params.temperatureC === 180 &&
        params.microwavePct === 20 &&
        params.hotAirPct === 60 &&
        params.poeDurationS >= 35 &&
        params.poeDurationS <= 45;

      if (!configValid) {
        for (const piece of pieces) {
          this.recordOrderError(
            piece.orderId,
            POE_FEEDBACK_MESSAGES.RAPID_OVEN_TIP,
            25
          );
        }
      }

      const targetRealS = poeToRealSeconds('horno_rapido', params.poeDurationS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'horno_rapido',
        pieceIds: [...pieceIds],
        config: params,
        targetPoeS: params.poeDurationS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
        traySpacingValid: true,
      };
      for (const piece of pieces) {
        piece.location = 'horno';
        piece.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed(
        'BAKE_STARTED',
        'Horno rápido iniciado.',
        slot,
        configValid ? 'success' : 'warning'
      );
    }

    if (equipment === 'tostador') {
      const params = equipmentConfig.params;
      const tempValid = params.temperatureC === 160;
      const timeValid = params.poeDurationS >= 180 && params.poeDurationS <= 240;

      if (!tempValid || !timeValid) {
        for (const piece of pieces) {
          this.recordOrderError(
            piece.orderId,
            POE_FEEDBACK_MESSAGES.TOASTER_TIP,
            25
          );
        }
      }

      const targetRealS = poeToRealSeconds('tostador', params.poeDurationS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'tostador',
        pieceIds: [...pieceIds],
        config: params,
        targetPoeS: params.poeDurationS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.TOASTER_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
        traySpacingValid: true,
      };
      for (const piece of pieces) {
        piece.location = 'horno';
        piece.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed(
        'BAKE_STARTED',
        'Horno tostador / freidora de aire iniciado.',
        slot,
        tempValid && timeValid ? 'success' : 'warning'
      );
    }

    // Convección
    const params = equipmentConfig.params;
    let traySpacingValid = true;
    const placedItems = pieces
      .filter((p) => p.trayPosition !== null)
      .map((p) => p.trayPosition!);

    if (placedItems.length >= 1) {
      const spacing = checkTraySpacing(placedItems);
      if (!spacing.valid) {
        traySpacingValid = false;
        for (const piece of pieces) {
          this.recordOrderError(piece.orderId, spacing.message, 25);
        }
        return this.fail('SPACING_TOO_CLOSE', spacing.message);
      }
    }

    this.validateConvectionParams(pieces, params);

    const targetRealS = poeToRealSeconds('conveccion', params.poeDurationS);
    const slot: ActiveOvenSlot = {
      id: `slot_${this.nextSlotSeq++}`,
      equipment: 'conveccion',
      pieceIds: [...pieceIds],
      config: params,
      targetPoeS: params.poeDurationS,
      targetRealS,
      scaleFactor: DUAL_CLOCK_CONFIG.CONVECTION_SCALE,
      poeElapsedS: 0,
      realElapsedS: 0,
      min3AlertTriggered: false,
      min3Watched: false,
      completed: false,
      traySpacingValid,
    };

    for (const piece of pieces) {
      piece.location = 'horno';
      piece.qualityState = 'en_horno';
    }
    this.ovenSlots.push(slot);
    return this.succeed('BAKE_STARTED', 'Horno de convección iniciado.', slot);
  }

  private validateConvectionParams(
    pieces: CroissantPiece[],
    params: ConvectionConfig
  ): void {
    for (const piece of pieces) {
      if (params.ventilation !== 'media_baja') {
        this.recordOrderError(
          piece.orderId,
          'Ventilación incorrecta: convección requiere ventilación media-baja.',
          20
        );
      }

      if (piece.fillingType === 'fundente' || piece.orderId === 7) {
        if (params.temperatureC > 175) {
          this.recordOrderError(
            piece.orderId,
            'Temperatura > 175 °C quema cubierta en rellenos fundentes (usar 165 °C).',
            25
          );
        } else if (params.temperatureC < 165) {
          this.recordOrderError(
            piece.orderId,
            'Temperatura insuficiente (< 165 °C) para relleno fundente.',
            20
          );
        } else if (params.temperatureC !== 165) {
          this.recordOrderError(
            piece.orderId,
            'Para rellenos fundentes el POE especifica 165 °C.',
            5
          );
        }
      } else if (params.temperatureC < 165 || params.temperatureC > 175) {
        this.recordOrderError(
          piece.orderId,
          'Temperatura fuera de rango POE en convección (165–175 °C).',
          20
        );
      }

      if (
        piece.orderId === 6 ||
        (piece.cutStyle === 'cortado_longitudinal' &&
          piece.fillingType !== 'fundente' &&
          piece.orderId !== 7)
      ) {
        if (params.poeDurationS > 180) {
          this.recordOrderError(
            piece.orderId,
            'Rellenos fríos: hornear > 3 min reseca el pan abierto (POE 2–3 min).',
            20
          );
        } else if (params.poeDurationS < 120) {
          this.recordOrderError(
            piece.orderId,
            'Tiempo insuficiente para pan de relleno frío (POE 2–3 min).',
            15
          );
        }
      } else if (piece.origin === 'refrigerado') {
        if (params.poeDurationS < 300 || params.poeDurationS > 360) {
          this.recordOrderError(
            piece.orderId,
            'Producto refrigerado 0–4 °C requiere 5–6 min en convección.',
            25
          );
        }
      } else if (piece.fillingType !== 'fundente' && piece.orderId !== 7) {
        if (params.poeDurationS < 180 || params.poeDurationS > 240) {
          this.recordOrderError(
            piece.orderId,
            'Temperatura ambiente requiere 3–4 min en convección.',
            20
          );
        }
      }
    }
  }

  public pullPieceEarly(pieceId: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const slotIndex = this.ovenSlots.findIndex((s) => s.pieceIds.includes(pieceId));
    if (slotIndex === -1) {
      return this.fail('PIECE_NOT_IN_OVEN', 'La pieza no está dentro de un horno activo.');
    }

    const slot = this.ovenSlots[slotIndex];
    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    piece.cumulativePoeBakeS += slot.poeElapsedS;
    piece.bakeHistory.push({
      equipment: slot.equipment,
      configSummary: JSON.stringify(slot.config),
      poeBakedS: roundTo(slot.poeElapsedS, 2),
      realBakedS: roundTo(slot.realElapsedS, 2),
      completedFullCycle: false,
    });

    // Retirar pieza de este slot
    slot.pieceIds = slot.pieceIds.filter((id) => id !== pieceId);
    if (slot.pieceIds.length === 0) {
      this.ovenSlots.splice(slotIndex, 1);
    }

    piece.location = 'charola';
    if (piece.fillingType === 'fundente' || piece.orderId === 7) {
      if (piece.cumulativePoeBakeS < 240) {
        piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_UNDERBAKED_TEMP_C;
        piece.qualityState = 'coccion_incompleta';
        piece.hasCompletedThermalCycle = false;
      } else {
        piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C;
        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
      }
    } else {
      piece.qualityState = 'coccion_incompleta';
      piece.hasCompletedThermalCycle = false;
    }

    return this.succeed(
      'PULLED_EARLY',
      'Pieza retirada del horno antes de finalizar ciclo.',
      piece,
      'warning'
    );
  }

  public watchToaster(slotId?: string): ActionResult {
    const slot = slotId
      ? this.ovenSlots.find((s) => s.id === slotId && s.equipment === 'tostador')
      : this.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);

    if (!slot) {
      return this.fail('NO_TOASTER_ACTIVE', 'No hay tostador/air-fryer activo.');
    }

    if (!slot.min3AlertTriggered && slot.poeElapsedS + EPSILON < DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S) {
      return this.fail(
        'TOO_EARLY_TO_WATCH',
        'La vigilancia obligatoria del tostador ocurre al minuto 3 (03:00 POE).',
        'warning'
      );
    }

    slot.min3Watched = true;
    slot.min3AlertTriggered = false;
    for (const id of slot.pieceIds) {
      const piece = this.pieces.get(id);
      if (piece) piece.toasterWatchedAtMin3 = true;
    }

    return this.succeed(
      'TOASTER_WATCHED',
      'Vigilancia al Minuto 3 confirmada: puntas protegidas.'
    );
  }

  private completeOvenSlot(slot: ActiveOvenSlot): void {
    slot.completed = true;
    slot.poeElapsedS = slot.targetPoeS;
    slot.realElapsedS = slot.targetRealS;

    for (const pieceId of slot.pieceIds) {
      const piece = this.pieces.get(pieceId);
      if (!piece) continue;

      piece.cumulativePoeBakeS += slot.targetPoeS;
      piece.bakeHistory.push({
        equipment: slot.equipment,
        configSummary: JSON.stringify(slot.config),
        poeBakedS: slot.targetPoeS,
        realBakedS: slot.targetRealS,
        completedFullCycle: true,
      });

      if (slot.equipment === 'microondas') {
        piece.soggy = true;
        piece.qualityState = 'gomoso';
        piece.location = 'merma';
        piece.hasCompletedThermalCycle = true;
        this.microwaveViolations++;
        this.recordOrderError(
          piece.orderId,
          POE_FEEDBACK_MESSAGES.MICROWAVE_FORBIDDEN,
          70
        );
        this.recordWasteEntry(
          piece.id,
          piece.orderId,
          'Microondas convencional (gomoso)'
        );
        this.emitEvent('microwave_trap_triggered', { pieceId: piece.id });
        this.emitFeedback('error', 'MICROWAVE_FORBIDDEN', POE_FEEDBACK_MESSAGES.MICROWAVE_FORBIDDEN);
        continue;
      }

      if (slot.equipment === 'tostador') {
        const cfg = slot.config as ToasterConfig;
        if (!slot.min3Watched || cfg.temperatureC > 160) {
          piece.burntTips = true;
          piece.qualityState = 'quemado';
          piece.location = 'merma';
          piece.hasCompletedThermalCycle = true;
          this.recordOrderError(
            piece.orderId,
            'Puntas quemadas en tostador: debes vigilar al min 3 a 160 °C y repetir la pieza.',
            35
          );
          this.recordWasteEntry(
            piece.id,
            piece.orderId,
            'Puntas quemadas (sin vigilar Min 3)'
          );
          this.emitEvent('toaster_burnt_tips', { pieceId: piece.id });
          this.emitFeedback(
            'error',
            'TOASTER_BURNT_TIPS',
            'Puntas quemadas por no vigilar al minuto 3 en tostador/freidora de aire. Repite la pieza.'
          );
          continue;
        }

        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
        piece.internalTempC = 68;
        piece.location = 'charola';
      } else if (slot.equipment === 'horno_rapido') {
        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
        piece.internalTempC = 66;
        piece.location = 'charola';
      } else if (slot.equipment === 'conveccion') {
        const cfg = slot.config as ConvectionConfig;
        piece.location = 'charola';

        // Día anterior sin atomizador -> seca (-50% calidad)
        if (piece.origin === 'dia_anterior' && piece.atomizerSprays === 0) {
          piece.dry = true;
          piece.qualityState = 'seco';
          piece.hasCompletedThermalCycle = true;
          this.recordOrderError(
            piece.orderId,
            POE_FEEDBACK_MESSAGES.ATOMIZER_MISSING,
            35
          );
          this.emitFeedback(
            'warning',
            'ATOMIZER_MISSING',
            POE_FEEDBACK_MESSAGES.ATOMIZER_MISSING
          );
        } else if (piece.fillingType === 'fundente' || piece.orderId === 7) {
          if (cfg.temperatureC > 175) {
            piece.burntTips = true;
            piece.qualityState = 'quemado';
            piece.hasCompletedThermalCycle = true;
          } else if (piece.cumulativePoeBakeS < 240) {
            // Caso límite Comanda #7: cocción incompleta < 4 min -> 54.8 °C, permite devolver al horno
            piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_UNDERBAKED_TEMP_C;
            piece.qualityState = 'coccion_incompleta';
            piece.hasCompletedThermalCycle = false;
          } else {
            piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C;
            piece.qualityState = 'optimo';
            piece.hasCompletedThermalCycle = true;
          }
        } else {
          piece.hasCompletedThermalCycle = true;
          piece.internalTempC = 67;
          const orderDef = piece.orderId ? getOrderDefinition(piece.orderId) : null;
          piece.qualityState =
            orderDef?.requiresRackRest && !piece.restedOnRack
              ? 'listo_para_reposo'
              : 'optimo';
        }
      }

      this.emitEvent('bake_completed', {
        pieceId: piece.id,
        equipment: slot.equipment,
        qualityState: piece.qualityState,
      });
    }

    this.ovenSlots = this.ovenSlots.filter((s) => s.id !== slot.id);
  }

  public moveToRestRack(pieceId: string): ActionResult<ActiveRackSlot> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    if (!piece.hasCompletedThermalCycle) {
      return this.fail(
        'NOT_BAKED_YET',
        'La pieza debe completar el horneado antes de pasar a la rejilla de reposo.'
      );
    }

    piece.location = 'rejilla';
    piece.trayPosition = null;
    const rackSlot: ActiveRackSlot = {
      pieceId: piece.id,
      targetPoeS: DUAL_CLOCK_CONFIG.REST_RACK_POE_S,
      targetRealS: DUAL_CLOCK_CONFIG.REST_RACK_REAL_S,
      poeElapsedS: 0,
      realElapsedS: 0,
      completed: false,
    };
    this.rackSlots.push(rackSlot);

    return this.succeed(
      'RACK_REST_STARTED',
      'Pieza colocada en rejilla metálica de reposo (01:00 POE / 4 s reales).',
      rackSlot
    );
  }

  public verifyRapidWarmCenter(pieceId: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }
    if (!piece.hasCompletedThermalCycle) {
      return this.fail('NOT_BAKED_YET', 'Hornea primero en horno rápido.');
    }

    piece.rapidWarmCenterChecked = true;
    return this.succeed(
      'RAPID_WARM_VERIFIED',
      'Centro tibio verificado sin ablandar la capa exterior.',
      piece
    );
  }

  public probePiece(
    pieceId: string
  ): ActionResult<{ tempC: number; passed: boolean; piece: CroissantPiece }> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceId}.`);
    }

    piece.probeMeasured = true;
    const tempC = piece.internalTempC;
    const passed = tempC >= GEOMETRY_CONSTANTS.PROBE_MIN_TEMP_C;

    this.emitEvent('probe_measured', { pieceId: piece.id, tempC, passed });

    if (!passed) {
      this.emitFeedback(
        'warning',
        'PROBE_UNDER_65',
        POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65
      );
      this.notifyStateChange();
      return {
        ok: false,
        code: 'PROBE_UNDER_65',
        message: POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65,
        data: { tempC, passed: false, piece },
      };
    }

    return this.succeed(
      'PROBE_OK',
      `Sonda digital: ${tempC.toFixed(1)} °C (>= 65 °C ✓).`,
      { tempC, passed: true, piece }
    );
  }

  public plateAndServe(
    orderId: number,
    pieceIds: string[]
  ): ActionResult<OrderProgress> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const def = getOrderDefinition(orderId);
    const progress = this.getOrderProgress(orderId);
    if (!progress) {
      return this.fail('ORDER_NOT_FOUND', `Comanda #${orderId} no encontrada.`);
    }

    if (progress.status === 'pendiente') {
      return this.fail(
        'ORDER_NOT_ARRIVED',
        `La Comanda #${orderId} aún no ha llegado.`
      );
    }

    if (progress.status === 'completada') {
      return this.fail(
        'ORDER_ALREADY_COMPLETED',
        `La Comanda #${orderId} ya fue despachada.`
      );
    }

    if (pieceIds.length !== def.quantity) {
      return this.fail(
        'WRONG_QUANTITY',
        `La Comanda #${orderId} requiere ${def.quantity} pieza(s), recibidas ${pieceIds.length}.`
      );
    }

    const pieces = pieceIds
      .map((id) => this.pieces.get(id))
      .filter((p): p is CroissantPiece => Boolean(p));

    if (pieces.length !== pieceIds.length) {
      return this.fail('PIECE_NOT_FOUND', 'Alguna pieza no existe.');
    }

    for (const piece of pieces) {
      if (piece.soggy || piece.burntTips || piece.location === 'merma') {
        return this.fail(
          'INVALID_PIECE_FOR_SERVICE',
          'No se puede servir una pieza quemada, gomosa o marcada como merma. Repite la pieza.'
        );
      }

      if (!piece.hasCompletedThermalCycle) {
        if (piece.qualityState === 'coccion_incompleta') {
          return this.fail(
            'INCOMPLETE_BAKE_RETURN_TO_OVEN',
            POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65
          );
        }
        return this.fail(
          'PIECE_NOT_BAKED',
          'Todas las piezas deben completar el horneado antes de emplatar.'
        );
      }

      // Validar equipo recomendado vs usado
      const usedRecommended = piece.bakeHistory.some(
        (b) => b.equipment === def.recommendedEquipment
      );
      if (!usedRecommended) {
        this.recordOrderError(
          orderId,
          `Equipo distinto al indicado en POE (recomendado: ${def.recommendedEquipment}).`,
          25
        );
      }

      // Reposo obligatorio de 1 min en rejilla para Convección simple (#1, #4, #5)
      if (def.requiresRackRest && !piece.restedOnRack) {
        this.recordOrderError(
          orderId,
          POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING,
          20
        );
      }

      // Verificación centro tibio horno rápido (#2)
      if (def.requiresRapidWarmCheck && !piece.rapidWarmCenterChecked) {
        this.recordOrderError(
          orderId,
          'Falta verificar centro tibio sin ablandar exterior en horno rápido.',
          15
        );
      }

      // Relleno frío (#6)
      if (def.requiresColdCut) {
        if (piece.cutStyle !== 'cortado_longitudinal') {
          this.recordOrderError(
            orderId,
            POE_FEEDBACK_MESSAGES.COLD_FILLING_CUT_REQUIRED,
            25
          );
        }
        if (!piece.coldFillingAdded) {
          return this.fail(
            'COLD_FILLING_MISSING',
            'Agrega los ingredientes fríos (jamón/queso o ensalada) inmediatamente antes de emplatar.'
          );
        }
      }

      // Relleno fundente (#7)
      if (def.requiresProbe65C) {
        if (piece.fillingType !== 'fundente') {
          return this.fail(
            'MELTING_FILLING_MISSING',
            'La Comanda #7 requiere un croissant con relleno fundente.'
          );
        }
        if (!piece.probeMeasured || piece.internalTempC < GEOMETRY_CONSTANTS.PROBE_MIN_TEMP_C) {
          return this.fail(
            'PROBE_REQUIRED_BEFORE_PLATING',
            'Comprueba con la sonda digital que el núcleo alcance >= 65 °C antes de servir.'
          );
        }
      }

      piece.location = 'plato';
      piece.trayPosition = null;
    }

    // PEPS rotación completa en Comanda #5
    if (def.requiresPeps && !this.coldStorage.pepsRotatedCorrectly) {
      this.recordOrderError(
        orderId,
        'Faltó rotar el Lote C-1 (Día 1) desde -18 °C a refrigeración 0–4 °C (PEPS).',
        20
      );
    }

    progress.status = 'completada';
    progress.completedAtS = roundTo(this.elapsedS, 3);
    progress.servedPieceIds = [...pieceIds];
    progress.scoreAwarded = clamp(70 - progress.penaltyPoints, 0, 70);
    progress.optimal = progress.errors.length === 0 && progress.scoreAwarded === 70;

    this.emitEvent('order_completed', {
      orderId,
      scoreAwarded: progress.scoreAwarded,
      optimal: progress.optimal,
    });

    // Verificar cierre temprano de Fase 1 si ya se completaron todas las comandas
    this.checkServicioCompletion();

    return this.succeed(
      'ORDER_SERVED',
      `Comanda #${orderId} despachada (${progress.scoreAwarded}/70 pts).`,
      progress,
      progress.optimal ? 'success' : 'warning'
    );
  }

  // =========================================================================
  // FASE 2 — CIERRE, CALIDAD Y AUDITORÍA DE MERMA (> 15 min)
  // =========================================================================

  private transitionToCierre(): void {
    if (this.phase === 'cierre' || this.phase === 'resumen') return;
    const prev = this.phase;
    this.phase = 'cierre';
    this.phaseElapsedS = 0;

    // Generar las 2 piezas de auditoría de cierre en expositor
    const piezaA = this.createPiece('fresco', null, null);
    piezaA.isPhase2AuditPiece = true;
    piezaA.auditId = 'pieza_a';
    piezaA.shelfLifeMinutes = 4;
    piezaA.location = 'expositor';
    piezaA.qualityState = 'optimo';
    piezaA.hasCompletedThermalCycle = true;
    piezaA.restedOnRack = true;
    piezaA.internalTempC = 64;

    const piezaB = this.createPiece('fresco', null, null);
    piezaB.isPhase2AuditPiece = true;
    piezaB.auditId = 'pieza_b';
    piezaB.shelfLifeMinutes = 18;
    piezaB.location = 'expositor';
    piezaB.qualityState = 'caducado';
    piezaB.hasCompletedThermalCycle = true;
    piezaB.internalTempC = 32;

    this.emitEvent('phase_changed', { from: prev, to: 'cierre' });
    this.notifyStateChange();
  }

  private getAuditPiece(auditId: 'pieza_a' | 'pieza_b'): CroissantPiece | undefined {
    return Array.from(this.pieces.values()).find((p) => p.auditId === auditId);
  }

  public inspectAuditPiece(
    auditId: 'pieza_a' | 'pieza_b',
    baseChecked = true
  ): ActionResult<CroissantPiece> {
    if (this.phase !== 'cierre') {
      return this.fail('NOT_IN_CIERRE', 'La inspección de cierre solo aplica en Fase 2.');
    }
    const piece = this.getAuditPiece(auditId);
    if (!piece) {
      return this.fail('AUDIT_PIECE_NOT_FOUND', `Pieza de auditoría no encontrada: ${auditId}.`);
    }
    piece.inspectedBase = baseChecked;
    return this.succeed(
      'AUDIT_INSPECTED',
      auditId === 'pieza_a'
        ? 'Pieza A (4 min): dorado brillante, capas crujientes y base limpia.'
        : 'Pieza B (18 min > 15 min): perdió calidad óptima y solicita recalentamiento.',
      piece,
      auditId === 'pieza_a' ? 'success' : 'warning'
    );
  }

  public approveDisplayQuality(
    auditId: 'pieza_a' | 'pieza_b'
  ): ActionResult<CroissantPiece> {
    if (this.phase !== 'cierre') {
      return this.fail('NOT_IN_CIERRE', 'La auditoría solo está activa en Fase 2.');
    }
    const piece = this.getAuditPiece(auditId);
    if (!piece) {
      return this.fail('AUDIT_PIECE_NOT_FOUND', `Pieza no encontrada: ${auditId}.`);
    }

    if (auditId === 'pieza_b' || piece.shelfLifeMinutes > PHASE_TIMINGS.MAX_SHELF_LIFE_MINUTES) {
      return this.fail(
        'CANNOT_APPROVE_EXPIRED_PIECE',
        'La Pieza B supera los 15 min (18 min). Debe rechazarse el recalentamiento y registrarse como merma operativa.'
      );
    }

    this.audit.piezaAApproved = true;
    piece.inspectedBase = true;
    const res = this.succeed(
      'PIEZA_A_APPROVED',
      'Pieza A aprobada (+100 pts): cumple estándar dorado brillante, capas crujientes y base limpia.',
      piece
    );
    this.checkCierreInteractiveCompletion();
    return res;
  }

  public logOperationalWaste(
    pieceIdOrAuditId: string,
    reason?: WasteReason
  ): ActionResult<WasteLogEntry> {
    const piece =
      this.pieces.get(pieceIdOrAuditId) ??
      Array.from(this.pieces.values()).find((p) => p.auditId === pieceIdOrAuditId);

    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', `Pieza no encontrada: ${pieceIdOrAuditId}.`);
    }

    if (piece.auditId === 'pieza_a') {
      return this.fail(
        'PIEZA_A_IS_OPTIMAL',
        'La Pieza A (4 min) está en estado óptimo y debe aprobarse, no desecharse.'
      );
    }

    if (piece.auditId === 'pieza_b' && reason !== 'Vida útil > 15 min') {
      return this.fail(
        'INVALID_WASTE_REASON',
        'Selecciona el motivo exacto en la Bitácora de Merma Operativa: "Vida útil > 15 min".'
      );
    }

    const effectiveReason: WasteReason = reason ?? 'Vida útil > 15 min';
    piece.location = 'merma';
    const entry = this.recordWasteEntry(piece.id, piece.orderId, effectiveReason);

    if (piece.auditId === 'pieza_b') {
      this.audit.piezaBWasteLogged = true;
    }

    const res = this.succeed(
      'WASTE_LOGGED',
      `Merma operativa registrada (${effectiveReason}).`,
      entry
    );
    this.checkCierreInteractiveCompletion();
    return res;
  }

  private recordWasteEntry(
    pieceId: string,
    orderId: number | null,
    reason: WasteReason
  ): WasteLogEntry {
    const entry: WasteLogEntry = {
      id: `waste_${this.nextWasteSeq++}`,
      pieceId,
      orderId,
      reason,
      timestampS: roundTo(this.elapsedS, 3),
    };
    this.wasteLog.push(entry);
    this.emitEvent('waste_logged', { ...entry });
    return entry;
  }

  private checkCierreInteractiveCompletion(): void {
    if (
      this.phase === 'cierre' &&
      !this.audit.summaryStarted &&
      this.audit.piezaAApproved &&
      this.audit.piezaBWasteLogged
    ) {
      this.audit.summaryStarted = true;
      this.audit.summaryElapsedS = 0;
    }
  }

  public finishSummary(): ActionResult<FinalEvaluation> {
    if (this.phase === 'cierre') {
      this.transitionToResumen();
    }
    return this.succeed(
      'GAME_FINISHED',
      'Reporte final generado.',
      this.evaluateFinalResult()
    );
  }

  private transitionToResumen(): void {
    if (this.phase === 'resumen') return;
    const prev = this.phase;
    this.phase = 'resumen';
    this.phaseElapsedS = 0;
    const evaluation = this.evaluateFinalResult();
    this.emitEvent('phase_changed', { from: prev, to: 'resumen' });
    this.emitEvent('game_finished', { evaluation });
    this.notifyStateChange();
  }

  // =========================================================================
  // BUCLE DE TIEMPO DETERMINISTA (tick)
  // =========================================================================

  public tick(dtSeconds: number): POESnapshot {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new Error(`dtSeconds inválido: ${dtSeconds}`);
    }
    if (dtSeconds === 0 || this.phase === 'resumen') {
      return this.getSnapshot();
    }

    const maxStep = 0.25;
    let remaining = dtSeconds;
    while (remaining > EPSILON && (this.phase as GamePhase) !== 'resumen') {
      const step = Math.min(maxStep, remaining);
      remaining = Math.max(0, remaining - step);
      this.stepSimulation(step);
    }

    this.notifyStateChange();
    return this.getSnapshot();
  }

  private stepSimulation(dt: number): void {
    this.elapsedS += dt;
    this.phaseElapsedS += dt;

    // Monitoreo de vitrina abierta (> 6 s)
    if (this.vitrine.isOpen) {
      this.vitrine.openDurationS += dt;
      if (
        this.vitrine.openDurationS > PHASE_TIMINGS.VITRINE_OPEN_WARNING_S &&
        !this.vitrineWarningIssuedForCurrentOpen
      ) {
        this.vitrineWarningIssuedForCurrentOpen = true;
        this.vitrine.airCurrentWarnings++;
        this.emitEvent('vitrine_air_warning', {
          openDurationS: roundTo(this.vitrine.openDurationS, 2),
        });
        this.emitFeedback(
          'warning',
          'VITRINE_AIR_WARNING',
          POE_FEEDBACK_MESSAGES.VITRINE_AIR_WARNING
        );
      }
    }

    if (this.phase === 'apertura') {
      if (
        this.elapsedS + EPSILON >= PHASE_TIMINGS.APERTURA_DURATION_S &&
        this.isAperturaReady()
      ) {
        this.transitionToServicio(false);
        return;
      }

      if (
        this.elapsedS + EPSILON >= PHASE_TIMINGS.APERTURA_DURATION_S &&
        !this.isAperturaReady() &&
        !this.aperturaOvertimeWarned
      ) {
        this.aperturaOvertimeWarned = true;
        const missing = this.getMissingAperturaSteps();
        this.emitFeedback(
          'warning',
          'APERTURA_REMINDER',
          `Aviso cálido NOM-251: completa ${missing.join(', ')} para iniciar el servicio.`
        );
      }

      if (this.elapsedS + EPSILON >= PHASE_TIMINGS.APERTURA_HARD_CAP_S) {
        this.transitionToServicio(true);
      }
      return;
    }

    if (this.phase === 'servicio') {
      const p1Start = this.phase1StartTimeS ?? PHASE_TIMINGS.APERTURA_DURATION_S;
      const p1Elapsed = this.elapsedS - p1Start;

      // Llegada de comandas
      this.activateArrivedOrders();

      // Interrupción obligatoria NOM-251 (~02:53 = 128 s en Fase 1)
      if (
        !this.hygiene.interruptionTriggered &&
        p1Elapsed + EPSILON >= PHASE_TIMINGS.INTERRUPTION_PHASE1_OFFSET_S
      ) {
        this.triggerMandatoryInterruption();
      }

      // Avance de hornos y rejillas con Doble Reloj
      this.advanceEquipmentTimers(dt);

      // Revisión de prórroga y fin de Fase 1
      if (this.overtimeActive) {
        this.overtimeElapsedS += dt;
        const order7 = this.getOrderProgress(7);
        if (
          order7?.status === 'completada' ||
          this.overtimeElapsedS + EPSILON >= PHASE_TIMINGS.SERVICIO_OVERTIME_MAX_S
        ) {
          this.transitionToCierre();
          return;
        }
      } else if (p1Elapsed + EPSILON >= PHASE_TIMINGS.SERVICIO_DURATION_S) {
        const order7 = this.getOrderProgress(7);
        const order7InProgress =
          order7 !== undefined && order7.status !== 'completada';
        if (order7InProgress) {
          this.overtimeActive = true;
          this.overtimeElapsedS = 0;
          this.emitFeedback(
            'info',
            'SERVICIO_OVERTIME',
            'Prórroga automática de cierre (+25 s) activa para finalizar la Comanda #7.'
          );
        } else {
          this.transitionToCierre();
          return;
        }
      }

      return;
    }

    if (this.phase === 'cierre') {
      if (!this.audit.summaryStarted) {
        this.audit.interactiveElapsedS += dt;
        if (
          this.audit.interactiveElapsedS + EPSILON >=
          PHASE_TIMINGS.CIERRE_INTERACTIVE_S
        ) {
          this.audit.summaryStarted = true;
          this.audit.summaryElapsedS = 0;
        }
      } else {
        this.audit.summaryElapsedS += dt;
        if (
          this.audit.summaryElapsedS + EPSILON >=
          PHASE_TIMINGS.CIERRE_SUMMARY_S
        ) {
          this.transitionToResumen();
        }
      }
    }
  }

  private activateArrivedOrders(): void {
    const p1Start = this.phase1StartTimeS ?? PHASE_TIMINGS.APERTURA_DURATION_S;
    const p1Elapsed = this.elapsedS - p1Start;

    for (const def of ORDER_DEFINITIONS) {
      const progress = this.getOrderProgress(def.id);
      if (
        progress &&
        progress.status === 'pendiente' &&
        p1Elapsed + EPSILON >= def.arrivalPhase1S
      ) {
        progress.status = 'activa';
        progress.arrivedAtS = roundTo(this.elapsedS, 3);
        this.emitEvent('order_arrived', { orderId: def.id, code: def.code });
      }
    }
  }

  private triggerMandatoryInterruption(): void {
    if (this.hygiene.interruptionTriggered) return;
    this.hygiene.interruptionTriggered = true;
    this.hygiene.interruptionResolved = false;
    this.hygiene.interruptionStartedAtS = roundTo(this.elapsedS, 3);
    this.hygiene.hygieneClean = false;
    this.hygiene.washCompleted = false;
    this.hygiene.washProgress = 0;

    if (this.hygiene.utensilEquipped === 'guantes') {
      this.hygiene.glovesDirtyAfterInterruption = true;
      this.hygiene.glovesDiscarded = false;
    }

    this.emitEvent('interruption_triggered', {
      utensil: this.hygiene.utensilEquipped,
    });
    this.emitFeedback(
      'warning',
      'INTERRUPTION_TRIGGERED',
      this.hygiene.utensilEquipped === 'guantes'
        ? 'NOM-251 (Interrupción): (1) desecha los guantes usados, (2) lavado hasta antebrazos y (3) coloca guantes nuevos.'
        : POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
    );
  }

  private advanceEquipmentTimers(dt: number): void {
    const completedSlots: ActiveOvenSlot[] = [];

    for (const slot of this.ovenSlots) {
      if (slot.completed) continue;
      slot.realElapsedS += dt;
      slot.poeElapsedS = Math.min(
        slot.targetPoeS,
        slot.realElapsedS * slot.scaleFactor
      );

      // Alerta obligatoria al Minuto 3 en Tostador / Air-Fryer (12 s reales / 180 s POE)
      if (
        slot.equipment === 'tostador' &&
        !slot.min3AlertTriggered &&
        !slot.min3Watched &&
        slot.poeElapsedS + EPSILON >= DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S
      ) {
        slot.min3AlertTriggered = true;
        this.emitEvent('toaster_min3_alert', {
          slotId: slot.id,
          poeElapsedS: roundTo(slot.poeElapsedS, 2),
        });
        this.emitFeedback(
          'warning',
          'TOASTER_MIN3_ALERT',
          POE_FEEDBACK_MESSAGES.TOASTER_MIN3_BADGE
        );
      }

      if (slot.realElapsedS + EPSILON >= slot.targetRealS) {
        completedSlots.push(slot);
      }
    }

    for (const slot of completedSlots) {
      this.completeOvenSlot(slot);
    }

    // Rejilla de reposo
    const finishedRackPieceIds: string[] = [];
    for (const rack of this.rackSlots) {
      if (rack.completed) continue;
      rack.realElapsedS += dt;
      rack.poeElapsedS = Math.min(
        rack.targetPoeS,
        rack.realElapsedS * DUAL_CLOCK_CONFIG.REST_RACK_SCALE
      );
      const piece = this.pieces.get(rack.pieceId);
      if (piece) {
        piece.restProgressPoeS = rack.poeElapsedS;
      }

      if (rack.realElapsedS + EPSILON >= rack.targetRealS) {
        rack.completed = true;
        if (piece) {
          piece.restedOnRack = true;
          piece.restProgressPoeS = rack.targetPoeS;
          if (piece.qualityState === 'listo_para_reposo') {
            piece.qualityState = 'optimo';
          }
        }
        finishedRackPieceIds.push(rack.pieceId);
        this.emitEvent('rack_rest_completed', { pieceId: rack.pieceId });
      }
    }

    if (finishedRackPieceIds.length > 0) {
      this.rackSlots = this.rackSlots.filter(
        (r) => !finishedRackPieceIds.includes(r.pieceId)
      );
    }
  }

  private checkServicioCompletion(): void {
    if (this.phase !== 'servicio') return;
    const allCompleted = this.orders.every((o) => o.status === 'completada');
    if (!allCompleted) return;

    if (!this.hygiene.interruptionTriggered) {
      this.triggerMandatoryInterruption();
      return;
    }

    if (this.hygiene.interruptionResolved) {
      this.transitionToCierre();
    }
  }

  // =========================================================================
  // PUNTUACIÓN (0–1000) Y EVALUACIÓN PEDAGÓGICA (1–3 ESTRELLAS)
  // =========================================================================

  public computeScoreBreakdown(): ScoreBreakdown {
    const aperturaPts =
      this.hygiene.aperturaCompleted && !this.hygiene.aperturaAssistedFallback
        ? 100
        : 0;

    const relavadoPts = this.hygiene.interruptionTriggered
      ? this.hygiene.interruptionResolved
        ? 100
        : 0
      : this.phase === 'cierre' || this.phase === 'resumen'
        ? 0
        : 100;

    const hygienePenalty =
      (this.hygiene.bareHandAttempts +
        this.hygiene.prematureWashReleases +
        this.hygiene.interruptionViolations) *
      30;

    const nom251 = clamp(aperturaPts + relavadoPts - hygienePenalty, 0, 200);

    const ordersSum = this.orders.reduce((acc, o) => acc + o.scoreAwarded, 0);
    const allOrdersDone = this.orders.every((o) => o.status === 'completada');
    const noMicrowaveBonus =
      this.microwaveViolations === 0 &&
      (allOrdersDone || this.phase === 'cierre' || this.phase === 'resumen')
        ? 10
        : 0;
    const microwavePenalty = this.microwaveViolations * 150;

    const precisionPepsEquipos = clamp(
      ordersSum + noMicrowaveBonus - microwavePenalty,
      0,
      500
    );

    const piezaAPts = this.audit.piezaAApproved ? 100 : 0;
    const piezaBPts = this.audit.piezaBWasteLogged
      ? this.audit.doubleReheatAttempted
        ? 50
        : 100
      : 0;
    const calidadMerma = clamp(piezaAPts + piezaBPts, 0, 200);

    const ritmo = allOrdersDone ? (this.overtimeActive ? 50 : 100) : 0;

    const total = clamp(
      nom251 + precisionPepsEquipos + calidadMerma + ritmo,
      0,
      1000
    );

    return {
      nom251,
      precisionPepsEquipos,
      calidadMerma,
      ritmo,
      total,
    };
  }

  public evaluateFinalResult(): FinalEvaluation {
    const score = this.computeScoreBreakdown();
    const optimalOrdersCount = this.orders.filter((o) => o.optimal).length;
    const failedRules: FailedRule[] = [];
    const criticalFailures: string[] = [];

    if (!this.hygiene.aperturaCompleted || this.hygiene.aperturaAssistedFallback) {
      const msg = 'Apertura higiénica NOM-251 incompleta.';
      criticalFailures.push(msg);
      failedRules.push({
        id: 'nom251_apertura',
        category: 'NOM-251',
        message: msg,
        critical: true,
      });
    }

    if (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved) {
      const msg = 'Omitió re-lavado clínico hasta antebrazos tras la interrupción.';
      criticalFailures.push(msg);
      failedRules.push({
        id: 'nom251_relavado',
        category: 'NOM-251',
        message: msg,
        critical: true,
      });
    }

    if (this.hygiene.bareHandAttempts > 0) {
      failedRules.push({
        id: 'nom251_manos_desnudas',
        category: 'NOM-251',
        message: `Intentos de tocar producto con mano desnuda: ${this.hygiene.bareHandAttempts}.`,
        critical: false,
      });
    }

    if (this.microwaveViolations > 0) {
      const msg = 'Uso prohibido de microondas convencional.';
      criticalFailures.push(msg);
      failedRules.push({
        id: 'equipos_microondas',
        category: 'Equipos',
        message: msg,
        critical: true,
      });
    }

    if (this.audit.doubleReheatAttempted) {
      const msg = 'Intentó recalentar por segunda vez una pieza > 15 min.';
      criticalFailures.push(msg);
      failedRules.push({
        id: 'merma_doble_recalentado',
        category: 'Calidad y Merma',
        message: msg,
        critical: true,
      });
    }

    if (!this.audit.piezaBWasteLogged) {
      const msg = 'No registró la pieza > 15 min en la Bitácora de Merma Operativa.';
      criticalFailures.push(msg);
      failedRules.push({
        id: 'merma_no_registrada',
        category: 'Calidad y Merma',
        message: msg,
        critical: true,
      });
    }

    if (!this.audit.piezaAApproved) {
      failedRules.push({
        id: 'calidad_pieza_a',
        category: 'Calidad y Merma',
        message: 'No aprobó la pieza óptima en la auditoría de cierre.',
        critical: false,
      });
    }

    if (this.coldStorage.pepsErrors > 0) {
      failedRules.push({
        id: 'peps_rotacion',
        category: 'PEPS',
        message: `Errores de rotación PEPS en cadena de frío: ${this.coldStorage.pepsErrors}.`,
        critical: false,
      });
    }

    for (const order of this.orders) {
      if (order.status !== 'completada') {
        failedRules.push({
          id: `order_${order.orderId}_incomplete`,
          category: 'Ritmo',
          message: `Comanda #${order.orderId} sin despachar.`,
          critical: false,
        });
      } else if (order.errors.length > 0) {
        failedRules.push({
          id: `order_${order.orderId}_errors`,
          category: 'Equipos',
          message: `Comanda #${order.orderId}: ${order.errors.join(' | ')}`,
          critical: false,
        });
      }
    }

    const nom251Ok =
      this.hygiene.aperturaCompleted &&
      !this.hygiene.aperturaAssistedFallback &&
      (!this.hygiene.interruptionTriggered || this.hygiene.interruptionResolved);

    const noBareHandForGold = this.hygiene.bareHandAttempts === 0;
    const wasteOk = this.audit.piezaBWasteLogged && !this.audit.doubleReheatAttempted;

    let stars: 1 | 2 | 3 = 1;
    let tierLabel: FinalEvaluation['tierLabel'] = 'Requiere Refuerzo';

    if (
      criticalFailures.length === 0 &&
      score.total >= 850 &&
      nom251Ok &&
      noBareHandForGold &&
      this.microwaveViolations === 0 &&
      optimalOrdersCount >= 6 &&
      wasteOk
    ) {
      stars = 3;
      tierLabel = 'Maestro de La Barra Dorada';
    } else if (
      criticalFailures.length === 0 &&
      score.total >= 700 &&
      nom251Ok &&
      this.microwaveViolations === 0 &&
      wasteOk
    ) {
      stars = 2;
      tierLabel = 'Operador Certificado';
    }

    return {
      stars,
      tierLabel,
      score,
      optimalOrdersCount,
      totalOrdersCount: this.orders.length,
      microwaveViolations: this.microwaveViolations,
      criticalFailures,
      failedRules,
      passed: stars >= 2,
    };
  }

  // =========================================================================
  // SNAPSHOT SERIALIZABLE PARA ESCENA 3D, HUD Y QA AUTOMATIZADO
  // =========================================================================

  public getSnapshot(): POESnapshot {
    const trayPieces = this.getTrayPieces();
    const traySpacing = checkTraySpacing(
      trayPieces.map((p) => p.trayPosition!)
    );

    return structuredClone({
      phase: this.phase,
      elapsedS: roundTo(this.elapsedS, 3),
      phaseElapsedS: roundTo(this.phaseElapsedS, 3),
      phase1StartTimeS: this.phase1StartTimeS,
      overtimeActive: this.overtimeActive,
      overtimeElapsedS: roundTo(this.overtimeElapsedS, 3),
      canStartShiftManually: this.canStartShiftManually(),
      activeToolMode: this.activeToolMode,
      hygiene: this.hygiene,
      vitrine: this.vitrine,
      coldStorage: this.coldStorage,
      pieces: Array.from(this.pieces.values()),
      trayPieceIds: trayPieces.map((p) => p.id),
      traySpacing,
      ovenSlots: this.ovenSlots,
      rackSlots: this.rackSlots,
      orders: this.orders,
      wasteLog: this.wasteLog,
      audit: this.audit,
      microwaveViolations: this.microwaveViolations,
      score: this.computeScoreBreakdown(),
      evaluation: this.evaluateFinalResult(),
      lastFeedback: this.lastFeedback,
    });
  }
}
