import { DUAL_CLOCK_CONFIG, OrderDefinition, OrderProgress } from '../types/poe';

export const ORDER_DEFINITIONS: readonly OrderDefinition[] = [
  {
    id: 1,
    code: 'CMD-01',
    title: 'Clásico Fresco (×2)',
    description:
      'Extraer 2 croissants frescos de la vitrina seca, colocar en charola con separación >= 3 cm, hornear en convección (165–175 °C, vent. media-baja, 3:30) y reposar 1 min en rejilla.',
    quantity: 2,
    arrivalPhase1S: 0, // 00:45 nominal
    windowStartS: 45,
    windowEndS: 79,
    origin: 'fresco',
    recommendedEquipment: 'conveccion',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.CONVECTION_AMBIENT_POE_S,
    requiresSpacingCheck: true,
    requiresRackRest: true,
    requiresAtomizer: false,
    requiresPeps: false,
    requiresColdCut: false,
    requiresProbe65C: false,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'ninguno',
    allowedFillingVariants: ['ninguno'],
    hasMicrowaveTrapBadge: false,
  },
  {
    id: 2,
    code: 'CMD-02',
    title: 'Clásico Urgente (×1)',
    description:
      'Ignorar el atajo del microondas convencional. Calentar 1 croissant fresco en horno rápido (Prog. Panadería o 180 °C, 20% MW, 60% aire, 40 s) y verificar centro tibio.',
    quantity: 1,
    arrivalPhase1S: 17, // 01:02 nominal
    windowStartS: 79,
    windowEndS: 100,
    origin: 'fresco',
    recommendedEquipment: 'horno_rapido',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.RAPID_OVEN_POE_S,
    requiresSpacingCheck: false,
    requiresRackRest: false,
    requiresAtomizer: false,
    requiresPeps: false,
    requiresColdCut: false,
    requiresProbe65C: false,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: true,
    allowedFillingType: 'ninguno',
    allowedFillingVariants: ['ninguno'],
    hasMicrowaveTrapBadge: true,
  },
  {
    id: 3,
    code: 'CMD-03',
    title: 'Bajo Demanda (×1)',
    description:
      'Calentar 1 croissant fresco en tostador / freidora de aire a 160 °C durante 3:30 y pulsar Vigilar al minuto 3 para evitar puntas quemadas.',
    quantity: 1,
    arrivalPhase1S: 45, // 01:30 nominal
    windowStartS: 100,
    windowEndS: 126,
    origin: 'fresco',
    recommendedEquipment: 'tostador',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.TOASTER_POE_S,
    requiresSpacingCheck: false,
    requiresRackRest: false,
    requiresAtomizer: false,
    requiresPeps: false,
    requiresColdCut: false,
    requiresProbe65C: false,
    requiresMin3Watch: true,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'ninguno',
    allowedFillingVariants: ['ninguno'],
    hasMicrowaveTrapBadge: false,
  },
  {
    id: 4,
    code: 'CMD-04',
    title: 'Día Anterior (×1)',
    description:
      'Extraer 1 pieza de la bandeja Día Anterior, atomizar ligeramente (1–2 pulsaciones de agua purificada), hornear en convección 3:30 (165–175 °C, vent. media-baja) y reposar 1 min en rejilla.',
    quantity: 1,
    arrivalPhase1S: 65, // 01:50 nominal
    windowStartS: 126,
    windowEndS: 157,
    origin: 'dia_anterior',
    recommendedEquipment: 'conveccion',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.CONVECTION_AMBIENT_POE_S,
    requiresSpacingCheck: false,
    requiresRackRest: true,
    requiresAtomizer: true,
    requiresPeps: false,
    requiresColdCut: false,
    requiresProbe65C: false,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'ninguno',
    allowedFillingVariants: ['ninguno'],
    hasMicrowaveTrapBadge: false,
  },
  {
    id: 5,
    code: 'CMD-05',
    title: 'Pre-horneado Frío PEPS (×2)',
    description:
      'Extraer el lote PEPS más antiguo (Lote A 07:00) de refrigeración 0–4 °C, rotar Lote C-1 desde -18 °C a refrigeración, hornear 2 piezas (>= 3 cm) en convección 5:30 y reposar 1 min en rejilla.',
    quantity: 2,
    arrivalPhase1S: 95, // 02:20 nominal
    windowStartS: 157,
    windowEndS: 200,
    origin: 'refrigerado',
    recommendedEquipment: 'conveccion',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.CONVECTION_REFRIGERATED_POE_S,
    requiresSpacingCheck: true,
    requiresRackRest: true,
    requiresAtomizer: false,
    requiresPeps: true,
    requiresColdCut: false,
    requiresProbe65C: false,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'ninguno',
    allowedFillingVariants: ['ninguno'],
    hasMicrowaveTrapBadge: false,
  },
  {
    id: 6,
    code: 'CMD-06',
    title: 'Relleno Frío (×1)',
    description:
      'Cortar croissant fresco longitudinalmente con cuchillo de sierra (±20°), hornear solo el pan 2:30 en convección (165–175 °C) y añadir jamón/queso o ensalada al emplatar.',
    quantity: 1,
    arrivalPhase1S: 143, // 03:08 nominal
    windowStartS: 200,
    windowEndS: 226,
    origin: 'fresco',
    recommendedEquipment: 'conveccion',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.CONVECTION_COLD_FILLING_BREAD_POE_S,
    requiresSpacingCheck: false,
    requiresRackRest: false,
    requiresAtomizer: false,
    requiresPeps: false,
    requiresColdCut: true,
    requiresProbe65C: false,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'frio',
    allowedFillingVariants: ['jamon_queso', 'ensalada'],
    hasMicrowaveTrapBadge: false,
  },
  {
    id: 7,
    code: 'CMD-07',
    title: 'Relleno Fundente (×1)',
    description:
      'Hornear pieza completa o abierta con queso gratinar / chocolate / almendra a 165 °C por 4:30 en convección y validar núcleo >= 65 °C con sonda digital antes de servir.',
    quantity: 1,
    arrivalPhase1S: 166, // 03:31 nominal
    windowStartS: 226,
    windowEndS: 255,
    origin: 'fresco',
    recommendedEquipment: 'conveccion',
    recommendedPoeDurationS: DUAL_CLOCK_CONFIG.CONVECTION_MELTING_FILLING_POE_S,
    requiresSpacingCheck: false,
    requiresRackRest: false,
    requiresAtomizer: false,
    requiresPeps: false,
    requiresColdCut: false,
    requiresProbe65C: true,
    requiresMin3Watch: false,
    requiresRapidWarmCheck: false,
    allowedFillingType: 'fundente',
    allowedFillingVariants: ['queso_gratinar', 'chocolate', 'almendra'],
    hasMicrowaveTrapBadge: false,
  },
] as const;

export const POE_FEEDBACK_MESSAGES = {
  APERTURA_INCOMPLETE:
    'NOM-251: retira joyas, usa cofia/cubrebocas/uniforme limpio, lava hasta antebrazos y verifica superficies libres de grasa o residuos.',
  WASH_INCOMPLETE:
    'NOM-251: el lavado clínico debe cubrir hasta los antebrazos',
  WASH_WITH_GLOVES_BLOCKED:
    'NOM-251: Prohibido lavar con guantes puestos. Desecha los guantes usados primero.',
  BARE_HANDS:
    'NOM-251: Prohibido tocar el pan con manos desnudas. Usa pinzas desinfectadas o guantes desechables.',
  INTERRUPTION_TRIGGERED:
    'NOM-251: tras cualquier interrupción debes repetir el lavado clínico hasta los antebrazos antes de tocar utensilios o producto.',
  VITRINE_AIR_WARNING:
    'Cierra la vitrina seca para proteger el pan de corrientes de aire y evitar que se reseque',
  SPACING_TOO_CLOSE: 'Gap < 3 cm (mín. 3 cm)',
  SPACING_OK: '3 cm ✓',
  ATOMIZER_EXCESS:
    'Exceso de agua: con atomizado ligero basta para devolver humedad al interior',
  ATOMIZER_WRONG_TARGET:
    'Solo se atomiza ligeramente el pan del día anterior antes de hornear',
  ATOMIZER_MISSING:
    'Si el pan es del día anterior, atomiza ligeramente con agua purificada antes de hornear para devolver humedad al interior.',
  CONVECTION_RACK_MISSING:
    'Falta reposo de 1 min en rejilla para estabilizar vapor interno y recuperar crocancia',
  RAPID_OVEN_COLD_BLOCKED:
    'El horno rápido requiere pieza a temperatura ambiente (35–45 s)',
  RAPID_OVEN_TIP:
    'Horno rápido: 180 °C, 20% MW, 60% aire, 35–45 s; centro tibio sin ablandar corteza.',
  TOASTER_MIN3_BADGE: '⚠ Min 3 — Vigilar puntas',
  TOASTER_TIP:
    'El tostador/freidora de aire opera a 160 °C (3–4 min); vigila al minuto 3 para evitar puntas quemadas por cercanía con resistencias.',
  MICROWAVE_FORBIDDEN:
    'PROHIBICIÓN ESTRICTA: El microondas convencional destruye el hojaldre dejándolo gomoso y correoso en segundos.',
  COLD_FILLING_IN_OVEN:
    'Los rellenos fríos nunca se hornean; agrega los ingredientes fríos inmediatamente antes de emplatar.',
  COLD_FILLING_CUT_REQUIRED:
    'Rellenos fríos: corta a lo largo con cuchillo de sierra, calienta solo el pan 2–3 min en convección y rellena justo antes de emplatar.',
  MELTING_PROBE_UNDER_65:
    'Núcleo a 54.8 °C (< 65 °C). Devuelve al horno hasta alcanzar mínimo 65 °C internos.',
  DOUBLE_REHEAT_BLOCKED:
    'Prohibido recalentar una misma pieza dos veces. Tras 15 min pierde calidad óptima.',
} as const;

export function getOrderDefinition(orderId: number): OrderDefinition {
  const found = ORDER_DEFINITIONS.find((o) => o.id === orderId);
  if (!found) {
    throw new Error(`Comanda desconocida: ${orderId}`);
  }
  return found;
}

export function getAllOrderDefinitions(): readonly OrderDefinition[] {
  return ORDER_DEFINITIONS;
}

export function createInitialOrderProgress(): OrderProgress[] {
  return ORDER_DEFINITIONS.map((def) => ({
    orderId: def.id,
    status: 'pendiente',
    arrivedAtS: null,
    completedAtS: null,
    servedPieceIds: [],
    errors: [],
    penaltyPoints: 0,
    scoreAwarded: 0,
    optimal: false,
  }));
}
