import { describe, expect, it, vi } from 'vitest';
import {
  checkTraySpacing,
  POEEngine,
  poeToRealSeconds,
  realToPoeSeconds,
} from '../../src/core/poeEngine';
import { ORDER_DEFINITIONS, POE_FEEDBACK_MESSAGES } from '../../src/core/orders';
import {
  DUAL_CLOCK_CONFIG,
  PHASE_TIMINGS,
  POEGameEvent,
} from '../../src/types/poe';

function completeAllAperturaSteps(
  engine: POEEngine,
  utensil: 'pinzas' | 'guantes' = 'pinzas'
): void {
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
  engine.equipUtensil(utensil);
  engine.closeVitrine();
}

function advanceThroughApertura(
  engine: POEEngine,
  utensil: 'pinzas' | 'guantes' = 'pinzas',
  durationS = 45
): void {
  completeAllAperturaSteps(engine, utensil);
  engine.tick(durationS);
}

describe('POE La Barra Dorada — Motor Determinista', () => {
  describe('1. Definición de Comandas y Doble Reloj (POE vs Real)', () => {
    it('define exactamente 7 comandas fieles al GDD', () => {
      expect(ORDER_DEFINITIONS).toHaveLength(7);
      expect(ORDER_DEFINITIONS.map((o) => o.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(ORDER_DEFINITIONS[0].quantity).toBe(2);
      expect(ORDER_DEFINITIONS[1].hasMicrowaveTrapBadge).toBe(true);
      expect(ORDER_DEFINITIONS[2].requiresMin3Watch).toBe(true);
      expect(ORDER_DEFINITIONS[3].requiresAtomizer).toBe(true);
      expect(ORDER_DEFINITIONS[4].requiresPeps).toBe(true);
      expect(ORDER_DEFINITIONS[5].requiresColdCut).toBe(true);
      expect(ORDER_DEFINITIONS[6].requiresProbe65C).toBe(true);
    });

    it('convierte exactamente entre reloj real y reloj diegético POE', () => {
      expect(poeToRealSeconds('conveccion', 150)).toBe(10); // Solo pan relleno frío (2:30 -> 10 s)
      expect(poeToRealSeconds('conveccion', 210)).toBe(14); // Temp. ambiente (3:30 -> 14 s)
      expect(poeToRealSeconds('conveccion', 270)).toBe(18); // Relleno fundente (4:30 -> 18 s)
      expect(poeToRealSeconds('conveccion', 330)).toBe(22); // Refrigerado 0–4 °C (5:30 -> 22 s)
      expect(poeToRealSeconds('tostador', 210)).toBe(14); // Tostador (3:30 -> 14 s)
      expect(poeToRealSeconds('tostador', 180)).toBe(12); // Alerta Min 3 a 12 s reales
      expect(poeToRealSeconds('rejilla', 60)).toBe(4); // Reposo 1:00 -> 4 s
      expect(poeToRealSeconds('horno_rapido', 40)).toBeCloseTo(7, 6); // 40 s -> 7 s
      expect(poeToRealSeconds('microondas', 15)).toBe(2.5); // Trampa 15 s -> 2.5 s

      expect(realToPoeSeconds('conveccion', 14)).toBe(210);
      expect(realToPoeSeconds('horno_rapido', 7)).toBeCloseTo(40, 6);
      expect(realToPoeSeconds('microondas', 2.5)).toBe(15);
    });
  });

  describe('2. Fase 0 — Apertura NOM-251 y Ventanas Temporales', () => {
    it('bloquea arranque manual antes de 25 s, lo habilita a los 25 s y arranca automático a 45 s', () => {
      const engine = new POEEngine();
      completeAllAperturaSteps(engine);
      expect(engine.isAperturaReady()).toBe(true);

      // Antes de 25 s: botón Iniciar Turno bloqueado
      engine.tick(20);
      expect(engine.canStartShiftManually()).toBe(false);
      const early = engine.startShift();
      expect(early.ok).toBe(false);
      expect(early.code).toBe('EARLY_START_LOCKED');

      // A los 25 s: habilitado
      engine.tick(5);
      expect(engine.canStartShiftManually()).toBe(true);
      const started = engine.startShift();
      expect(started.ok).toBe(true);
      expect(engine.getSnapshot().phase).toBe('servicio');

      // Prueba arranque automático exacto a 45 s
      const engineAuto = new POEEngine();
      completeAllAperturaSteps(engineAuto);
      engineAuto.tick(45);
      expect(engineAuto.getSnapshot().phase).toBe('servicio');
      expect(engineAuto.getSnapshot().hygiene.aperturaCompleted).toBe(true);
    });

    it('emite aviso cálido a los 45 s si falta un paso y fuerza tope asistido a los 60 s sin 100 pts', () => {
      const engine = new POEEngine();
      engine.removeJewelry('reloj');
      engine.tick(46);
      expect(engine.getSnapshot().phase).toBe('apertura');
      expect(engine.getSnapshot().lastFeedback?.code).toBe('APERTURA_REMINDER');

      engine.tick(14); // llega a 60 s
      const snap = engine.getSnapshot();
      expect(snap.phase).toBe('servicio');
      expect(snap.hygiene.aperturaAssistedFallback).toBe(true);
      expect(snap.hygiene.aperturaCompleted).toBe(false);
      expect(snap.score.nom251).toBeLessThan(200);
    });

    it('exige lavado clínico 0–50% palmas + 50–100% antebrazos y penaliza soltar antes del 100%', () => {
      const engine = new POEEngine();
      const partial = engine.scrubHands(45);
      expect(partial.ok).toBe(true);
      expect(engine.getSnapshot().hygiene.washCompleted).toBe(false);

      const released = engine.releaseWash();
      expect(released.ok).toBe(false);
      expect(released.code).toBe('WASH_INCOMPLETE');
      expect(released.message).toContain('antebrazos');
      expect(engine.getSnapshot().hygiene.prematureWashReleases).toBe(1);
      expect(engine.getSnapshot().hygiene.washProgress).toBe(0);

      engine.scrubHands(50);
      const done = engine.scrubHands(50);
      expect(done.ok).toBe(true);
      expect(engine.getSnapshot().hygiene.washCompleted).toBe(true);
      expect(engine.getSnapshot().hygiene.hygieneClean).toBe(true);
    });

    it('bloquea tocar pan con manos desnudas (-30 pts y mensaje rojo coral)', () => {
      const engine = new POEEngine();
      // Completa todo menos equipar pinzas/guantes y avanza al tope asistido? No, en Fase 1 tras descartar guantes:
      advanceThroughApertura(engine, 'guantes', 45);
      engine.tick(128); // dispara interrupción a 02:53 (173 s)
      engine.discardUsedGloves();
      engine.scrubHands(100);
      // Ahora utensilEquipped === 'mano_desnuda'
      const blocked = engine.extractFromVitrine('superior_fresco', 1);
      expect(blocked.ok).toBe(false);
      expect(blocked.code).toBe('BARE_HANDS_BLOCKED');
      expect(blocked.message).toBe(POE_FEEDBACK_MESSAGES.BARE_HANDS);
      expect(engine.getSnapshot().hygiene.bareHandAttempts).toBe(1);
      expect(engine.getSnapshot().score.nom251).toBe(70); // 100 apertura + 0 relavado aún - 30
    });
  });

  describe('3. Interrupción NOM-251 (~02:53): Pinzas vs Guantes', () => {
    it('con pinzas exige re-lavado hasta antebrazos antes de tocar piezas o equipos', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(128); // 45 + 128 = 173 s (02:53)

      const snap = engine.getSnapshot();
      expect(snap.hygiene.interruptionTriggered).toBe(true);
      expect(snap.hygiene.hygieneClean).toBe(false);
      expect(snap.hygiene.interruptionResolved).toBe(false);

      const blocked = engine.extractFromVitrine('superior_fresco', 1);
      expect(blocked.ok).toBe(false);
      expect(blocked.code).toBe('INTERRUPTION_BLOCKED');
      expect(engine.getSnapshot().hygiene.interruptionViolations).toBe(1);

      engine.scrubHands(50);
      engine.scrubHands(50);
      expect(engine.getSnapshot().hygiene.hygieneClean).toBe(true);
      expect(engine.getSnapshot().hygiene.interruptionResolved).toBe(true);

      const ok = engine.extractFromVitrine('superior_fresco', 1);
      expect(ok.ok).toBe(true);
    });

    it('con guantes bloquea lavar con guantes puestos y exige desechar -> lavar -> guantes nuevos', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'guantes', 45);
      engine.tick(128); // 173 s

      // Prohibido lavar con guantes puestos
      const washBlocked = engine.scrubHands(30);
      expect(washBlocked.ok).toBe(false);
      expect(washBlocked.code).toBe('WASH_WITH_GLOVES_BLOCKED');

      // Prohibido ponerse guantes nuevos sin desechar/lavar
      const equipBlocked = engine.equipUtensil('guantes');
      expect(equipBlocked.ok).toBe(false);
      expect(equipBlocked.code).toBe('MUST_DISCARD_GLOVES_FIRST');

      // (1) Desechar guantes usados
      expect(engine.discardUsedGloves().ok).toBe(true);
      expect(engine.equipUtensil('guantes').ok).toBe(false); // aún falta lavado

      // (2) Lavado hasta antebrazos
      expect(engine.scrubHands(100).ok).toBe(true);
      expect(engine.getSnapshot().hygiene.interruptionResolved).toBe(false);

      // (3) Colocar guantes nuevos
      expect(engine.equipUtensil('guantes').ok).toBe(true);
      expect(engine.getSnapshot().hygiene.interruptionResolved).toBe(true);
      expect(engine.getSnapshot().hygiene.utensilEquipped).toBe('guantes');
    });
  });

  describe('4. Bloque 2 — Vitrina Seca, Cadena de Frío y PEPS', () => {
    it('advierte si la vitrina seca permanece abierta > 6 s y distingue fresco vs día anterior', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);

      engine.openVitrine();
      engine.tick(5);
      expect(engine.getSnapshot().vitrine.airCurrentWarnings).toBe(0);

      engine.tick(1.5); // > 6 s
      expect(engine.getSnapshot().vitrine.airCurrentWarnings).toBe(1);
      expect(engine.getSnapshot().lastFeedback?.message).toBe(
        POE_FEEDBACK_MESSAGES.VITRINE_AIR_WARNING
      );
      engine.closeVitrine();

      const fresh = engine.extractFromVitrine('superior_fresco', 1);
      const dayOld = engine.extractFromVitrine('inferior_ayer', 4);
      expect(fresh.data?.origin).toBe('fresco');
      expect(dayOld.data?.origin).toBe('dia_anterior');
    });

    it('bloquea hornear directo desde -18 °C y valida rotación PEPS (Lote A y Lote C-1)', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);

      // Bloquea extracción directa de congelación para hornear
      const fromFreezer = engine.extractFromColdStorage('LOTE_C1', 5);
      expect(fromFreezer.ok).toBe(false);
      expect(fromFreezer.code).toBe('FREEZER_DIRECT_BAKE_BLOCKED');

      // Error PEPS: tomar Lote B teniendo Lote A disponible
      const wrongPeps = engine.extractFromColdStorage('LOTE_B', 5);
      expect(wrongPeps.ok).toBe(true);
      expect(wrongPeps.code).toBe('EXTRACTED_COLD_PEPS_ERROR');
      expect(engine.getSnapshot().coldStorage.pepsErrors).toBe(2);

      // Extracción correcta PEPS: Lote A y rotación Lote C-1
      const rightPeps = engine.extractFromColdStorage('LOTE_A', 5);
      expect(rightPeps.ok).toBe(true);
      expect(rightPeps.code).toBe('EXTRACTED_COLD_PEPS_OK');

      const rotated = engine.rotateFreezerLotToFridge('LOTE_C1');
      expect(rotated.ok).toBe(true);
      expect(rotated.data?.zone).toBe('refrigeracion_0_4');
      expect(rotated.data?.temperatureC).toBe(2);
      expect(engine.getSnapshot().coldStorage.pepsRotatedCorrectly).toBe(true);
    });
  });

  describe('5. Bloque 3 — Geometría checkTraySpacing, Atomizador, 3 Hornos y Trampa Microondas', () => {
    it('calcula distancia superficie-a-superficie AABB en XZ incluyendo rotación y márgenes', () => {
      // 2 piezas 0.15 × 0.07 con rotación 0: halfX = 0.075 -> centros a 0.18 m = gap exacto 0.03 m
      const exact3cm = checkTraySpacing([
        { id: 'a', x: -0.09, z: 0, rotationY: 0 },
        { id: 'b', x: 0.09, z: 0, rotationY: 0 },
      ]);
      expect(exact3cm.valid).toBe(true);
      expect(exact3cm.minGapM).toBeCloseTo(0.03, 5);

      // Gap 2 cm (< 3 cm) debe fallar
      const tooClose = checkTraySpacing([
        { id: 'a', x: -0.085, z: 0 },
        { id: 'b', x: 0.085, z: 0 },
      ]);
      expect(tooClose.valid).toBe(false);
      expect(tooClose.minGapM).toBeCloseTo(0.02, 5);

      // Rotación 90° (PI/2): halfX = 0.035, halfZ = 0.075 -> centros X a 0.10 m => gap = 0.10 - 0.07 = 0.03 m
      const rotatedValid = checkTraySpacing([
        { id: 'a', x: -0.05, z: 0, rotationY: Math.PI / 2 },
        { id: 'b', x: 0.05, z: 0, rotationY: Math.PI / 2 },
      ]);
      expect(rotatedValid.valid).toBe(true);
      expect(rotatedValid.minGapM).toBeCloseTo(0.03, 5);

      // Separación en Z (apilados verticalmente): halfZ = 0.035 -> centros Z a ±0.055 => 0.11 - 0.07 = 0.04 m
      const stackedInZ = checkTraySpacing([
        { id: 'a', x: 0, z: -0.055 },
        { id: 'b', x: 0, z: 0.055 },
      ]);
      expect(stackedInZ.valid).toBe(true);
      expect(stackedInZ.minGapM).toBeCloseTo(0.04, 5);

      // Tocando borde de charola (0.40 m -> ±0.20 m): x = 0.125 -> borde en 0.20 (clearance 0 < 0.01)
      const edgeTouch = checkTraySpacing([{ id: 'a', x: 0.125, z: 0 }]);
      expect(edgeTouch.valid).toBe(false);
      expect(edgeTouch.edgeViolations).toContain('a');

      // Superposición
      const overlap = checkTraySpacing([
        { id: 'a', x: 0, z: 0 },
        { id: 'b', x: 0.05, z: 0 },
      ]);
      expect(overlap.valid).toBe(false);
      expect(overlap.minGapM).toBeLessThan(0);
    });

    it('valida atomizador (1-2 óptimo en día anterior, 0 seco -50%, >=3 exceso, error en fresco)', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(65); // llega Comanda #4 (día anterior)

      const fresh = engine.extractFromVitrine('superior_fresco', 1).data!;
      const wrongOrigin = engine.sprayPiece(fresh.id);
      expect(wrongOrigin.ok).toBe(false);
      expect(wrongOrigin.code).toBe('ATOMIZER_WRONG_ORIGIN');

      const dayOld = engine.extractFromVitrine('inferior_ayer', 4).data!;
      expect(engine.sprayPiece(dayOld.id).ok).toBe(true);
      expect(engine.sprayPiece(dayOld.id).ok).toBe(true);
      const excess = engine.sprayPiece(dayOld.id);
      expect(excess.code).toBe('ATOMIZER_EXCESS');

      // En un turno limpio: pieza día anterior sin atomizar -> sale seca y pierde 50% (-35 pts)
      const engineDry = new POEEngine();
      advanceThroughApertura(engineDry, 'pinzas', 45);
      engineDry.tick(65);
      const dryPiece = engineDry.extractFromVitrine('inferior_ayer', 4).data!;
      engineDry.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [dryPiece.id]
      );
      engineDry.tick(14);
      engineDry.moveToRestRack(dryPiece.id);
      engineDry.tick(4);
      const served = engineDry.plateAndServe(4, [dryPiece.id]);
      expect(served.ok).toBe(true);
      expect(served.data?.scoreAwarded).toBe(35);
      expect(engineDry.getSnapshot().pieces.find((p) => p.id === dryPiece.id)?.dry).toBe(
        true
      );
    });

    it('tostador 160 °C dispara alerta Min 3 a 12 s reales; vigilar salva pieza y omitir quema puntas', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(45); // llega Comanda #3

      const p1 = engine.extractFromVitrine('superior_fresco', 3).data!;
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [p1.id]
      );

      // A los 12 s reales (180 s POE) salta alerta Min 3
      engine.tick(12);
      expect(engine.getSnapshot().ovenSlots[0].min3AlertTriggered).toBe(true);
      expect(engine.getSnapshot().lastFeedback?.message).toBe(
        POE_FEEDBACK_MESSAGES.TOASTER_MIN3_BADGE
      );

      // Sin vigilar al llegar a 14 s -> puntas quemadas y merma
      engine.tick(2);
      const burnt = engine.getSnapshot().pieces.find((p) => p.id === p1.id)!;
      expect(burnt.burntTips).toBe(true);
      expect(burnt.qualityState).toBe('quemado');
      expect(burnt.location).toBe('merma');
      expect(engine.plateAndServe(3, [p1.id]).ok).toBe(false);

      // Repetir pieza vigilando en ventana 12-14 s -> éxito
      const p2 = engine.extractFromVitrine('superior_fresco', 3).data!;
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [p2.id]
      );
      engine.tick(12.5);
      expect(engine.watchToaster().ok).toBe(true);
      engine.tick(1.5);
      const crisp = engine.getSnapshot().pieces.find((p) => p.id === p2.id)!;
      expect(crisp.burntTips).toBe(false);
      expect(crisp.qualityState).toBe('optimo');
    });

    it('horno rápido rechaza piezas refrigeradas y microondas destruye la pieza (-150 pts + merma)', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(17); // Comanda #2

      const cold = engine.extractFromColdStorage('LOTE_A', 5).data!;
      const coldBlocked = engine.startBake(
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
        [cold.id]
      );
      expect(coldBlocked.ok).toBe(false);
      expect(coldBlocked.message).toBe(POE_FEEDBACK_MESSAGES.RAPID_OVEN_COLD_BLOCKED);

      // Trampa microondas
      const victim = engine.extractFromVitrine('superior_fresco', 2).data!;
      engine.startBake({ equipment: 'microondas' }, [victim.id]);
      engine.tick(2.5);

      const snap = engine.getSnapshot();
      const soggyPiece = snap.pieces.find((p) => p.id === victim.id)!;
      expect(soggyPiece.soggy).toBe(true);
      expect(soggyPiece.qualityState).toBe('gomoso');
      expect(snap.microwaveViolations).toBe(1);
      expect(snap.wasteLog.length).toBe(1);
      expect(snap.lastFeedback?.message).toBe(POE_FEEDBACK_MESSAGES.MICROWAVE_FORBIDDEN);
      expect(snap.evaluation.stars).toBe(1);
    });

    it('logOperationalWaste en Comanda #2 tras microondas registra merma gomosa y permite cerrar con otra pieza sana manteniendo 1 estrella', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(17); // Comanda #2 activa

      // Pieza cae en la trampa de microondas
      const victim = engine.extractFromVitrine('superior_fresco', 2).data!;
      engine.startBake({ equipment: 'microondas' }, [victim.id]);
      engine.tick(2.5);

      const wasteRes = engine.logOperationalWaste(
        victim.id,
        'Microondas convencional (gomoso)'
      );
      expect(wasteRes.ok).toBe(true);
      expect(wasteRes.data?.orderId).toBe(2);
      expect(wasteRes.data?.reason).toBe('Microondas convencional (gomoso)');

      // No permite servir la pieza gomosa
      expect(engine.plateAndServe(2, [victim.id]).ok).toBe(false);

      // Otra pieza sana en horno rápido sí permite cerrar la Comanda #2
      const healthy = engine.extractFromVitrine('superior_fresco', 2).data!;
      expect(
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
          [healthy.id]
        ).ok
      ).toBe(true);
      engine.tick(7);
      expect(engine.verifyRapidWarmCenter(healthy.id).ok).toBe(true);

      const served = engine.plateAndServe(2, [healthy.id]);
      expect(served.ok).toBe(true);
      expect(served.data?.status).toBe('completada');

      const snap = engine.getSnapshot();
      expect(
        snap.wasteLog.some(
          (w) =>
            w.pieceId === victim.id &&
            w.orderId === 2 &&
            w.reason === 'Microondas convencional (gomoso)'
        )
      ).toBe(true);
      expect(snap.microwaveViolations).toBe(1);
      expect(snap.evaluation.stars).toBe(1);
      expect(snap.evaluation.passed).toBe(false);
    });
  });

  describe('6. Bloque 4 — Rellenos Fríos (#6) vs Rellenos Fundentes (#7)', () => {
    it('Comanda #6 exige corte longitudinal con cuchillo de sierra (±20°), bloquea relleno frío en horno y hornea solo pan 2:30', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(143); // llega Comanda #6 (03:08)
      // Resolver interrupción que también disparó a 128 s
      engine.scrubHands(100);

      const p = engine.extractFromVitrine('superior_fresco', 6).data!;

      // Bloquea hornear antes de cortar
      expect(
        engine.startBake(
          {
            equipment: 'conveccion',
            params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
          },
          [p.id]
        ).ok
      ).toBe(false);

      // Bloquea ángulo > ±20° y cuchillo incorrecto
      expect(engine.cutPiece(p.id, 'otro', 0).ok).toBe(false);
      expect(engine.cutPiece(p.id, 'cuchillo_sierra', 35).ok).toBe(false);
      expect(engine.cutPiece(p.id, 'cuchillo_sierra', 12).ok).toBe(true);

      // Bloquea agregar relleno frío antes de hornear
      const earlyColdFilling = engine.addFilling(p.id, 'jamon_queso');
      expect(earlyColdFilling.ok).toBe(false);
      expect(earlyColdFilling.message).toBe(
        POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN
      );

      // Hornea solo el pan 2:30 (150 s POE = 10 s reales) en flujo limpio
      const engineClean = new POEEngine();
      advanceThroughApertura(engineClean, 'pinzas', 45);
      engineClean.tick(143);
      engineClean.scrubHands(100);
      const pClean = engineClean.extractFromVitrine('superior_fresco', 6).data!;
      expect(engineClean.cutPiece(pClean.id, 'cuchillo_sierra', 12).ok).toBe(true);
      expect(
        engineClean.startBake(
          {
            equipment: 'conveccion',
            params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
          },
          [pClean.id]
        ).ok
      ).toBe(true);
      engineClean.tick(10);

      // Agrega relleno frío antes de emplatar y sirve
      expect(engineClean.addFilling(pClean.id, 'jamon_queso').ok).toBe(true);
      const served = engineClean.plateAndServe(6, [pClean.id]);
      expect(served.ok).toBe(true);
      expect(served.data?.optimal).toBe(true);
      expect(served.data?.scoreAwarded).toBe(70);
    });

    it('Comanda #7 mide sonda >= 65 °C y permite devolver cocción incompleta (< 4 min -> 54.8 °C) sin marcar doble recalentamiento', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(166); // llega Comanda #7 (03:31)
      engine.scrubHands(100); // resuelve interrupción

      const p = engine.extractFromVitrine('superior_fresco', 7).data!;
      expect(engine.addFilling(p.id, 'queso_gratinar').ok).toBe(true);

      // Se saca temprano a los 2:30 (150 s POE = 10 s reales)
      expect(
        engine.startBake(
          {
            equipment: 'conveccion',
            params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
          },
          [p.id]
        ).ok
      ).toBe(true);
      engine.tick(10);
      expect(engine.pullPieceEarly(p.id).ok).toBe(true);

      // Sonda lee 54.8 °C (< 65 °C)
      const firstProbe = engine.probePiece(p.id);
      expect(firstProbe.ok).toBe(false);
      expect(firstProbe.data?.tempC).toBe(54.8);
      expect(firstProbe.message).toBe(
        POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65
      );

      // Devuelve al horno para completar cocción (NO es doble recalentamiento)
      const resumeBake = engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 120 },
        },
        [p.id]
      );
      expect(resumeBake.ok).toBe(true);
      expect(engine.getSnapshot().audit.doubleReheatAttempted).toBe(false);
      engine.tick(8); // 150 + 120 = 270 s POE

      const secondProbe = engine.probePiece(p.id);
      expect(secondProbe.ok).toBe(true);
      expect(secondProbe.data?.tempC).toBe(67.4);

      const served = engine.plateAndServe(7, [p.id]);
      expect(served.ok).toBe(true);
    });

    it('Comanda #7 (relleno fundente) permite corte longitudinal con cuchillo de sierra + queso_gratinar + 165 °C 270 s + sonda >= 65 °C con optimal === true y 0 errores', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);
      engine.tick(166); // llega Comanda #7 (03:31)
      engine.scrubHands(100); // resuelve interrupción NOM-251

      const p = engine.extractFromVitrine('superior_fresco', 7).data!;
      expect(engine.cutPiece(p.id, 'cuchillo_sierra', 0).ok).toBe(true);
      expect(engine.addFilling(p.id, 'queso_gratinar').ok).toBe(true);

      expect(
        engine.startBake(
          {
            equipment: 'conveccion',
            params: {
              temperatureC: 165,
              ventilation: 'media_baja',
              poeDurationS: 270,
            },
          },
          [p.id]
        ).ok
      ).toBe(true);

      engine.tick(18); // 270 s POE = 18 s reales

      const probe = engine.probePiece(p.id);
      expect(probe.ok).toBe(true);
      expect(probe.data?.tempC).toBeGreaterThanOrEqual(65);

      const served = engine.plateAndServe(7, [p.id]);
      expect(served.ok).toBe(true);
      expect(served.data?.optimal).toBe(true);
      expect(served.data?.errors).toHaveLength(0);
      expect(served.data?.scoreAwarded).toBe(70);
    });
  });

  describe('7. Bloque 5 — Cierre, Auditoría de Merma, Prórroga, Eventos y Partida Completa 1,000 pts', () => {
    it('ejecuta un turno completo óptimo de 00:00 a 05:00 exactos logrando 1,000 pts y 3 estrellas', () => {
      const events: POEGameEvent[] = [];
      const stateSnapshots = vi.fn();
      const feedbacks = vi.fn();

      const engine = new POEEngine({
        onStateChange: stateSnapshots,
        onFeedback: feedbacks,
        onEvent: (ev) => events.push(ev),
      });

      // Fase 0: 0–45 s
      advanceThroughApertura(engine, 'pinzas', 45);
      expect(engine.getSnapshot().phase).toBe('servicio');
      expect(stateSnapshots).toHaveBeenCalled();
      expect(feedbacks).toHaveBeenCalled();

      // Comanda #1 (×2 frescos, Convección >=3cm, 3:30 + 1:00 rejilla)
      const c1a = engine.extractFromVitrine('superior_fresco', 1).data!;
      const c1b = engine.extractFromVitrine('superior_fresco', 1).data!;
      expect(engine.placeOnTray(c1a.id, { x: -0.09, z: 0 }).ok).toBe(true);
      expect(engine.placeOnTray(c1b.id, { x: 0.09, z: 0 }).ok).toBe(true);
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
      expect(engine.plateAndServe(1, [c1a.id, c1b.id]).ok).toBe(true); // t = 63 s (Comanda #2 ya llegó a 62 s)

      // Comanda #2 (×1 fresco, Horno rápido 40 s = 7 s reales + check tibio)
      const c2 = engine.extractFromVitrine('superior_fresco', 2).data!;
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
      expect(engine.plateAndServe(2, [c2.id]).ok).toBe(true); // t = 70 s

      // Esperar llegada de Comanda #3 (llega a 90 s)
      engine.tick(20);
      const c3 = engine.extractFromVitrine('superior_fresco', 3).data!;
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [c3.id]
      );
      engine.tick(12.5);
      expect(engine.watchToaster().ok).toBe(true);
      engine.tick(1.5);
      expect(engine.plateAndServe(3, [c3.id]).ok).toBe(true); // t = 104 s

      // Esperar llegada de Comanda #4 (llega a 110 s)
      engine.tick(6);
      const c4 = engine.extractFromVitrine('inferior_ayer', 4).data!;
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
      expect(engine.plateAndServe(4, [c4.id]).ok).toBe(true); // t = 128 s

      // Esperar llegada de Comanda #5 (llega a 140 s)
      engine.tick(12);
      const c5a = engine.extractFromColdStorage('LOTE_A', 5).data!;
      const c5b = engine.extractFromColdStorage('LOTE_A', 5).data!;
      expect(engine.rotateFreezerLotToFridge('LOTE_C1').ok).toBe(true);
      engine.placeOnTray(c5a.id, { x: -0.09, z: 0 });
      engine.placeOnTray(c5b.id, { x: 0.09, z: 0 });
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
        },
        [c5a.id, c5b.id]
      );

      // Durante los 22 s de horneado, llega Comanda #6 (188 s) y la Interrupción NOM-251 a 173 s (02:53)!
      engine.tick(33); // t = 173 s -> dispara interrupción
      expect(engine.getSnapshot().hygiene.interruptionTriggered).toBe(true);
      // Resolver interrupción con re-lavado hasta antebrazos antes de sacar #5
      engine.scrubHands(50);
      engine.scrubHands(50);
      expect(engine.getSnapshot().hygiene.interruptionResolved).toBe(true);

      // Comanda #5 terminó a 140 + 22 = 162 s (ya lista para rejilla)
      engine.moveToRestRack(c5a.id);
      engine.moveToRestRack(c5b.id);
      engine.tick(4); // t = 177 s
      expect(engine.plateAndServe(5, [c5a.id, c5b.id]).ok).toBe(true);

      // Esperar llegada de Comanda #6 (188 s)
      engine.tick(11);
      const c6 = engine.extractFromVitrine('superior_fresco', 6).data!;
      engine.cutPiece(c6.id, 'cuchillo_sierra', 5);
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
        },
        [c6.id]
      );
      engine.tick(10); // t = 198 s
      engine.addFilling(c6.id, 'ensalada');
      expect(engine.plateAndServe(6, [c6.id]).ok).toBe(true);

      // Esperar llegada de Comanda #7 (211 s)
      engine.tick(13);
      const c7 = engine.extractFromVitrine('superior_fresco', 7).data!;
      engine.addFilling(c7.id, 'chocolate');
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
        },
        [c7.id]
      );
      engine.tick(18); // t = 229 s
      expect(engine.probePiece(c7.id).ok).toBe(true);
      expect(engine.plateAndServe(7, [c7.id]).ok).toBe(true);

      // Debe haber pasado automáticamente a Fase 2 ('cierre') dentro del tiempo objetivo
      expect(engine.getSnapshot().phase).toBe('cierre');
      expect(engine.getSnapshot().overtimeActive).toBe(false);

      // Fase 2: Inspección de Pieza A (4 min) y rechazo + merma de Pieza B (18 min)
      engine.inspectAuditPiece('pieza_a', true);
      expect(engine.approveDisplayQuality('pieza_a').ok).toBe(true);

      engine.inspectAuditPiece('pieza_b', true);
      // Aprobar Pieza B debe estar bloqueado
      expect(engine.approveDisplayQuality('pieza_b').ok).toBe(false);
      // Registrar Pieza B en Bitácora de Merma Operativa
      expect(engine.logOperationalWaste('pieza_b', 'Vida útil > 15 min').ok).toBe(
        true
      );

      // Avanzar 12 s de resumen final -> 'resumen'
      engine.tick(12);
      const finalSnap = engine.getSnapshot();
      expect(finalSnap.phase).toBe('resumen');
      expect(finalSnap.elapsedS).toBeLessThanOrEqual(
        PHASE_TIMINGS.TOTAL_TARGET_DURATION_S
      );

      // Validar JSON serializable del snapshot
      const roundTrip = JSON.parse(JSON.stringify(finalSnap));
      expect(roundTrip.score.total).toBe(1000);

      expect(finalSnap.score).toEqual({
        nom251: 200,
        precisionPepsEquipos: 500,
        calidadMerma: 200,
        ritmo: 100,
        total: 1000,
      });
      expect(finalSnap.evaluation.stars).toBe(3);
      expect(finalSnap.evaluation.tierLabel).toBe('Maestro de La Barra Dorada');
      expect(finalSnap.evaluation.optimalOrdersCount).toBe(7);
      expect(finalSnap.evaluation.failedRules).toHaveLength(0);
      expect(events.some((e) => e.type === 'game_finished')).toBe(true);
    });

    it('bloquea recalentar Pieza B (> 15 min) en Fase 2 y activa prórroga +25 s en Comanda #7', () => {
      const engine = new POEEngine();
      advanceThroughApertura(engine, 'pinzas', 45);

      // Avanzar hasta 255 s sin haber completado Comanda #7
      engine.tick(210);
      let snap = engine.getSnapshot();
      expect(snap.phase).toBe('servicio');
      expect(snap.overtimeActive).toBe(true);

      // Completar prórroga de 25 s -> entra a Fase 2 (cierre)
      engine.tick(25);
      snap = engine.getSnapshot();
      expect(snap.phase).toBe('cierre');

      const piezaB = snap.pieces.find((p) => p.auditId === 'pieza_b')!;
      expect(piezaB.shelfLifeMinutes).toBe(18);

      // Intentar recalentar Pieza B en cualquier horno -> bloqueado con mensaje exacto
      const reheatAttempt = engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
        },
        [piezaB.id]
      );
      expect(reheatAttempt.ok).toBe(false);
      expect(reheatAttempt.code).toBe('DOUBLE_REHEAT_BLOCKED');
      expect(reheatAttempt.message).toBe(
        POE_FEEDBACK_MESSAGES.DOUBLE_REHEAT_BLOCKED
      );

      // Incluso si luego registra merma y aprueba A, el intento de doble recalentado fuerza 1 estrella
      engine.approveDisplayQuality('pieza_a');
      engine.logOperationalWaste('pieza_b', 'Vida útil > 15 min');
      engine.finishSummary();

      const evalResult = engine.getSnapshot().evaluation;
      expect(evalResult.stars).toBe(1);
      expect(evalResult.tierLabel).toBe('Requiere Refuerzo');
      expect(evalResult.criticalFailures.length).toBeGreaterThan(0);
    });

    it('otorga 2 estrellas (Operador Certificado) con NOM-251 y merma OK, 0 microondas y < 6/7 óptimas o 700–849 pts', () => {
      const listenerCalls: string[] = [];
      const engine = new POEEngine();
      const unsub = engine.on('order_completed', (ev) => {
        listenerCalls.push(String(ev.payload?.orderId));
      });

      expect(engine.setToolMode('pinzas').ok).toBe(true);
      advanceThroughApertura(engine, 'pinzas', 45);

      // Comanda #1 sin reposo en rejilla (-20 pts, no óptima)
      const c1a = engine.extractFromVitrine('superior_fresco', 1).data!;
      const c1b = engine.extractFromVitrine('superior_fresco', 1).data!;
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
      engine.plateAndServe(1, [c1a.id, c1b.id]);

      // Comanda #2 óptima
      engine.tick(3);
      const c2 = engine.extractFromVitrine('superior_fresco', 2).data!;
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
      engine.plateAndServe(2, [c2.id]);

      // Comanda #3 óptima (llega a 90 s)
      engine.tick(21);
      const c3 = engine.extractFromVitrine('superior_fresco', 3).data!;
      engine.startBake(
        { equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } },
        [c3.id]
      );
      engine.tick(12.5);
      engine.watchToaster();
      engine.tick(1.5);
      engine.plateAndServe(3, [c3.id]);

      // Comanda #4 sin atomizar (-35 pts, no óptima) y sin reposo (-20 pts) (llega a 110 s)
      engine.tick(6);
      const c4 = engine.extractFromVitrine('inferior_ayer', 4).data!;
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
        },
        [c4.id]
      );
      engine.tick(14);
      engine.plateAndServe(4, [c4.id]);

      // Comanda #5 usando Lote B primero (error PEPS -25 pts, no óptima) (llega a 140 s)
      engine.tick(16);
      const c5a = engine.extractFromColdStorage('LOTE_B', 5).data!;
      const c5b = engine.extractFromColdStorage('LOTE_A', 5).data!;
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
      engine.tick(33); // dispara interrupción a 173 s
      engine.scrubHands(100);
      engine.moveToRestRack(c5a.id);
      engine.moveToRestRack(c5b.id);
      engine.tick(4);
      engine.plateAndServe(5, [c5a.id, c5b.id]);

      // Desuscribirse antes de #6 y #7
      unsub();

      // Comanda #6 óptima
      engine.tick(11);
      const c6 = engine.extractFromVitrine('superior_fresco', 6).data!;
      engine.cutPiece(c6.id, 'cuchillo_sierra', 0);
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
        },
        [c6.id]
      );
      engine.tick(10);
      engine.addFilling(c6.id, 'jamon_queso');
      engine.plateAndServe(6, [c6.id]);

      // Comanda #7 óptima
      engine.tick(13);
      const c7 = engine.extractFromVitrine('superior_fresco', 7).data!;
      engine.addFilling(c7.id, 'almendra');
      engine.startBake(
        {
          equipment: 'conveccion',
          params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
        },
        [c7.id]
      );
      engine.tick(18);
      engine.probePiece(c7.id);
      engine.plateAndServe(7, [c7.id]);

      // Fase 2
      engine.approveDisplayQuality('pieza_a');
      engine.logOperationalWaste('pieza_b', 'Vida útil > 15 min');
      engine.finishSummary();

      const snap = engine.getSnapshot();
      expect(listenerCalls).toEqual(['1', '2', '3', '4', '5']);
      expect(snap.evaluation.optimalOrdersCount).toBe(4);
      expect(snap.score.total).toBeGreaterThanOrEqual(700);
      expect(snap.evaluation.stars).toBe(2);
      expect(snap.evaluation.tierLabel).toBe('Operador Certificado');
      expect(snap.evaluation.passed).toBe(true);
    });
  });
});
