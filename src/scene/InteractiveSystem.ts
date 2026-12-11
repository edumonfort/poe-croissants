import * as THREE from 'three';
import { COUNTER_TOP_Y, type KitchenEnvironment } from './KitchenEnvironment';
import type { SceneManager } from './SceneManager';

export interface InteractionCallbacks {
  onTapStation: (stationId: string) => void;
  onTapPiece: (pieceId: string) => void;
  onDropPieceOnTray: (pieceId: string, localX: number, localZ: number) => void;
  onDropPieceOnStation: (pieceId: string, stationId: string) => void;
  onSwipeCutPiece: (pieceId: string, angleDeg: number) => void;
  getToolMode: () => 'tocar' | 'pinzas' | 'sonda';
  canDragPiece: (pieceId: string) => boolean;
}

export class InteractiveSystem {
  private readonly canvas: HTMLCanvasElement;
  private readonly sceneManager: SceneManager;
  private readonly kitchen: KitchenEnvironment;
  private readonly callbacks: InteractionCallbacks;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly counterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -COUNTER_TOP_Y);
  private readonly intersectPoint = new THREE.Vector3();

  private activePointerId: number | null = null;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private downHitId: string | null = null;
  private draggingPieceId: string | null = null;
  private swipingCutPieceId: string | null = null;
  private panningPortrait = false;
  private movedDist = 0;

  constructor(
    canvas: HTMLCanvasElement,
    sceneManager: SceneManager,
    kitchen: KitchenEnvironment,
    callbacks: InteractionCallbacks
  ) {
    this.canvas = canvas;
    this.sceneManager = sceneManager;
    this.kitchen = kitchen;
    this.callbacks = callbacks;

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
  }

  private setNdc(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  }

  private raycastInteractive(clientX: number, clientY: number): string | null {
    this.setNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.sceneManager.camera);
    // 1. Primero comprobar mallas dinámicas visibles (piezas de croissant, charola sucia, puertas animadas, utensilios)
    const hits = this.raycaster.intersectObjects(this.kitchen.interactiveObjects, true);
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const h of hits) {
      if (!h.object.visible) continue;
      let p: THREE.Object3D | null = h.object;
      let vis = true;
      while (p) {
        if (!p.visible) {
          vis = false;
          break;
        }
        p = p.parent;
      }
      if (!vis) continue;
      const id = h.object.userData.interactiveId as string | undefined;
      if (id && h.distance < bestDist) {
        bestDist = h.distance;
        bestId = id;
      }
    }

    // 2. Comprobar hitboxes AABB de estaciones fusionadas estáticamente (priorizando piezas si están más cerca)
    const hitPt = new THREE.Vector3();
    for (const hb of this.kitchen.stationHitBoxes) {
      if (this.raycaster.ray.intersectBox(hb.box, hitPt)) {
        const d = hitPt.distanceTo(this.raycaster.ray.origin);
        if (d < bestDist && !(bestId && bestId.startsWith('piece:') && bestDist - d < 0.08)) {
          bestDist = d;
          bestId = hb.id;
        }
      }
    }
    return bestId;
  }

  private projectOntoCounter(clientX: number, clientY: number): THREE.Vector3 | null {
    this.setNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.sceneManager.camera);
    return this.raycaster.ray.intersectPlane(this.counterPlane, this.intersectPoint)
      ? this.intersectPoint.clone()
      : null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null) return;
    this.activePointerId = e.pointerId;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.lastX = e.clientX;
    this.movedDist = 0;
    this.draggingPieceId = null;
    this.swipingCutPieceId = null;
    this.panningPortrait = false;

    const hitId = this.raycastInteractive(e.clientX, e.clientY);
    this.downHitId = hitId;

    const mode = this.callbacks.getToolMode();
    if (hitId && hitId.startsWith('piece:')) {
      const pieceId = hitId.slice(6);
      if (mode === 'sonda') {
        this.swipingCutPieceId = pieceId;
      } else if (this.callbacks.canDragPiece(pieceId)) {
        this.draggingPieceId = pieceId;
      }
    } else if (this.sceneManager.getIsPortrait()) {
      this.panningPortrait = true;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    const dx = e.clientX - this.lastX;
    this.lastX = e.clientX;
    this.movedDist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);

    if (this.draggingPieceId && this.movedDist > 8) {
      const pt = this.projectOntoCounter(e.clientX, e.clientY);
      if (pt) {
        pt.x = THREE.MathUtils.clamp(pt.x, -1.1, 1.1);
        pt.z = THREE.MathUtils.clamp(pt.z, -0.28, 0.30);
        this.kitchen.setDraggingPiece(this.draggingPieceId, pt);
      }
    } else if (this.panningPortrait && this.movedDist > 8) {
      this.sceneManager.nudgePortraitPan(-dx * 0.0028);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;

    if (this.swipingCutPieceId && this.movedDist >= 26) {
      // Gesto swipe longitudinal con cuchillo de sierra: ángulo respecto al eje horizontal
      const dx = e.clientX - this.downX;
      const dy = e.clientY - this.downY;
      let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      // Normalizar a [-90, 90] (da igual deslizar izquierda->derecha o derecha->izquierda)
      if (angleDeg > 90) angleDeg -= 180;
      if (angleDeg < -90) angleDeg += 180;
      this.callbacks.onSwipeCutPiece(this.swipingCutPieceId, Math.round(angleDeg));
      this.swipingCutPieceId = null;
      return;
    }

    if (this.draggingPieceId && this.movedDist > 12) {
      const pieceId = this.draggingPieceId;
      this.draggingPieceId = null;
      this.kitchen.setDraggingPiece(null);

      const pt = this.projectOntoCounter(e.clientX, e.clientY);
      if (pt) {
        // Comprobar zonas de destino táctil (charola, rejilla, plato, merma, hornos)
        const tc = this.kitchen.trayCenter;
        if (Math.abs(pt.x - tc.x) <= 0.22 && Math.abs(pt.z - tc.z) <= 0.17) {
          const lx = THREE.MathUtils.clamp(pt.x - tc.x, -0.16, 0.16);
          const lz = THREE.MathUtils.clamp(pt.z - tc.z, -0.11, 0.11);
          this.callbacks.onDropPieceOnTray(pieceId, lx, lz);
          return;
        }
        const rc = this.kitchen.rackCenter;
        if (Math.abs(pt.x - rc.x) <= 0.20 && Math.abs(pt.z - rc.z) <= 0.16) {
          this.callbacks.onDropPieceOnStation(pieceId, 'rack');
          return;
        }
        const pc = this.kitchen.plateCenter;
        if (Math.abs(pt.x - pc.x) <= 0.16 && Math.abs(pt.z - pc.z) <= 0.16) {
          this.callbacks.onDropPieceOnStation(pieceId, 'plate');
          return;
        }
        if (pt.x > 0.56) {
          const targetHit = this.raycastInteractive(e.clientX, e.clientY);
          if (targetHit === 'microwave' || targetHit === 'oven_rapid' || targetHit === 'oven_toaster' || targetHit === 'waste_bin') {
            this.callbacks.onDropPieceOnStation(pieceId, targetHit);
          } else {
            this.callbacks.onDropPieceOnStation(pieceId, 'oven_convection');
          }
          return;
        }
      }
      return;
    }

    this.draggingPieceId = null;
    this.swipingCutPieceId = null;
    this.panningPortrait = false;

    // Tap limpio (< 14 px de arrastre)
    if (this.movedDist <= 14 && this.downHitId) {
      if (this.downHitId.startsWith('piece:')) {
        this.callbacks.onTapPiece(this.downHitId.slice(6));
      } else {
        this.callbacks.onTapStation(this.downHitId);
      }
    }
  };
}
