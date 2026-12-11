import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AssetLoader, type PbrTextureSet } from './AssetLoader';
import {
  applyCroissantPreset,
  createCroissantCrustMaterial,
  createCrumbMaterial,
  prepareCroissantGeometry,
  type CroissantUniforms,
  type CroissantVisualPreset,
} from './CroissantShader';
import {
  createBrushedSteelTexture,
  createForbiddenMicrowaveTexture,
  createLcdDisplay,
  createMorningWindowBackdrop,
  createParchmentTexture,
  createSubwayTileTextures,
  updateOvenLcd,
  updateParchmentTexture,
  updateProbeLcd,
  type LcdDisplay,
  type ParchmentOverlay,
} from './LcdTextures';
import { ParticleFX } from './ParticleFX';
import type { CroissantPiece, POESnapshot } from '../types/poe';

export const COUNTER_TOP_Y = 0.90;

export interface StationWorldAnchor {
  id: string;
  label: string;
  pos: THREE.Vector3;
}

interface ActivePieceVisual {
  id: string;
  group: THREE.Group;
  wholeMesh: THREE.Mesh;
  cutGroup: THREE.Group;
  topHalf: THREE.Object3D;
  bottomHalf: THREE.Object3D;
  uniforms: CroissantUniforms;
  fillings: Map<string, THREE.Object3D>;
  blobShadow: THREE.Mesh;
  targetPos: THREE.Vector3;
  targetRotY: number;
  targetTiltX: number;
}

export class KitchenEnvironment {
  readonly root = new THREE.Group();
  readonly interactiveObjects: THREE.Object3D[] = [];
  readonly stationHitBoxes: Array<{ id: string; box: THREE.Box3 }> = [];
  readonly particles = new ParticleFX(24);
  readonly anchors = new Map<string, THREE.Vector3>();

  private readonly loader: AssetLoader;
  private readonly scene: THREE.Scene;

  // Materiales PBR compartidos (reduce draw calls y memoria VRAM)
  private oakMat!: THREE.MeshStandardMaterial;
  private oakDarkMat!: THREE.MeshStandardMaterial;
  private tileMat!: THREE.MeshStandardMaterial;
  private steelMat!: THREE.MeshStandardMaterial;
  private glassMat!: THREE.MeshStandardMaterial;
  private crumbMat!: THREE.MeshStandardMaterial;

  // Displays LCD dinámicos
  private lcdConvection!: LcdDisplay;
  private lcdRapid!: LcdDisplay;
  private lcdToaster!: LcdDisplay;
  private lcdFridge!: LcdDisplay;
  private lcdFreezer!: LcdDisplay;
  private lcdProbe!: LcdDisplay;
  private parchmentOverlay!: ParchmentOverlay;
  private dirtyParchmentOverlay!: ParchmentOverlay;

  // Referencias animables
  private vitrineDoorPivot: THREE.Object3D | null = null;
  private convectionDoorPivot: THREE.Object3D | null = null;
  private rapidDoorPivot: THREE.Object3D | null = null;
  private toasterDoorPivot: THREE.Object3D | null = null;
  private toasterCoilMat: THREE.MeshStandardMaterial | null = null;
  private fridgeDrawer: THREE.Object3D | null = null;
  private freezerDrawer: THREE.Object3D | null = null;
  private dirtyTrayGroup: THREE.Group | null = null;
  private cleanTrayGroup: THREE.Group | null = null;
  private sprayBottleObj: THREE.Object3D | null = null;
  private probeObj: THREE.Object3D | null = null;
  private probeHomePos = new THREE.Vector3(0.47, COUNTER_TOP_Y + 0.012, 0.23);
  private knifeObj: THREE.Object3D | null = null;
  private tongsObj: THREE.Object3D | null = null;
  private blobShadowMat!: THREE.MeshBasicMaterial;
  private blobShadowGeo = new THREE.PlaneGeometry(0.18, 0.12);

  // Showcase inicial fiel a concepto-1.png (visible antes de iniciar Fase 0)
  private showcaseGroup = new THREE.Group();
  private showcaseVisible = true;
  private showcaseSteamPos = new THREE.Vector3(0.38, COUNTER_TOP_Y + 0.045, 0.04);

  // Prototipos de croissant & rellenos para instanciación rápida
  private heroCroissantGeo!: THREE.BufferGeometry;
  private lod1CroissantGeo!: THREE.BufferGeometry;
  private cutTopProto!: THREE.Object3D;
  private cutBottomProto!: THREE.Object3D;
  private customerBaseY = 0;
  private fillingTemplates = new Map<string, THREE.Object3D>();
  private pieceVisuals = new Map<string, ActivePieceVisual>();
  private draggingPieceId: string | null = null;
  private blobShadowTex!: THREE.CanvasTexture;

  // Personaje Tripo animado al fondo tras la ventana
  private customerMixer: THREE.AnimationMixer | null = null;
  private customerGroup: THREE.Object3D | null = null;
  private customerReactionTimer = 0;

  // Estado animaciones efímeras
  private sprayAnimTimer = 0;
  private probeAnimTimer = 0;
  private probeTargetPos = new THREE.Vector3();
  private cutAnimTimer = 0;
  private vitrineInstancedFresh: THREE.InstancedMesh | null = null;
  private vitrineInstancedOld: THREE.InstancedMesh | null = null;

  // Posiciones clave de estaciones (coherentes con GDD 6.1 y concepto-1.png)
  readonly trayCenter = new THREE.Vector3(-0.07, COUNTER_TOP_Y + 0.008, 0.09);
  readonly rackCenter = new THREE.Vector3(0.38, COUNTER_TOP_Y + 0.026, 0.04);
  readonly plateCenter = new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.022, -0.02);
  readonly boardCenter = new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.018, 0.20);

  constructor(scene: THREE.Scene, loader: AssetLoader) {
    this.scene = scene;
    this.loader = loader;
    this.root.name = 'KitchenEnvironment';
    this.scene.add(this.root);
    this.root.add(this.particles.group);
    this.root.add(this.showcaseGroup);
    this.blobShadowTex = this.createBlobShadowTexture();
    this.blobShadowMat = new THREE.MeshBasicMaterial({
      map: this.blobShadowTex,
      transparent: true,
      depthWrite: false,
    });
  }

  private createBlobShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(42, 24, 10, 0.42)');
    g.addColorStop(0.6, 'rgba(42, 24, 10, 0.16)');
    g.addColorStop(1, 'rgba(42, 24, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private tagInteractive(obj: THREE.Object3D, interactiveId: string): void {
    obj.userData.interactiveId = interactiveId;
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.userData.interactiveId = interactiveId;
      }
    });
    this.interactiveObjects.push(obj);
  }

  private enableShadows(obj: THREE.Object3D, cast = true, receive = true): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = cast;
        child.receiveShadow = receive;
      }
    });
  }

  private applyPbr(mat: THREE.MeshStandardMaterial, set: PbrTextureSet | null): void {
    if (!set) return;
    mat.map = set.map;
    if (set.normalMap) mat.normalMap = set.normalMap;
    if (set.ormMap) {
      mat.aoMap = set.ormMap;
      mat.roughnessMap = set.ormMap;
      mat.metalnessMap = set.ormMap;
    }
    mat.needsUpdate = true;
  }

  async init(renderer: THREE.WebGLRenderer): Promise<void> {
    // 1. Cargar HDRI matinal Polyhaven + Textura roble miel PBR Polyhaven
    const [envTex, oakTex] = await Promise.all([
      this.loader.loadEnvironmentHDRI(renderer, './assets/hdri/morning_cafe_1k.hdr'),
      this.loader.loadPbrSet('./assets/textures/oak', 1.6, 1.0),
    ]);

    if (envTex) {
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.85;
    }

    // Materiales calibrados exactamente a concepto-1.png y style-guide.md
    this.oakMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F2D0A4'),
      roughness: 0.54,
      metalness: 0.0,
      envMapIntensity: 0.72,
    });
    this.applyPbr(this.oakMat, oakTex);

    this.oakDarkMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D5A470'),
      roughness: 0.58,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });
    this.applyPbr(this.oakDarkMat, oakTex);

    const subway = createSubwayTileTextures();
    this.tileMat = new THREE.MeshStandardMaterial({
      map: subway.map,
      normalMap: subway.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.24,
      metalness: 0.0,
      envMapIntensity: 0.85,
    });

    const brushedSteelMap = createBrushedSteelTexture();
    this.steelMat = new THREE.MeshStandardMaterial({
      map: brushedSteelMap,
      color: new THREE.Color('#E2E6EA'),
      roughness: 0.28,
      metalness: 0.86,
      envMapIntensity: 1.15,
    });

    this.glassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#E8F3F5'),
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      envMapIntensity: 1.3,
    });

    this.crumbMat = createCrumbMaterial();

    // LCDs y papeles encerados
    this.lcdConvection = createLcdDisplay(256, 64);
    this.lcdRapid = createLcdDisplay(256, 128);
    this.lcdToaster = createLcdDisplay(192, 96);
    this.lcdFridge = createLcdDisplay(256, 64);
    this.lcdFreezer = createLcdDisplay(256, 64);
    this.lcdProbe = createLcdDisplay(128, 256, '#9ed198');
    this.parchmentOverlay = createParchmentTexture();
    this.dirtyParchmentOverlay = createParchmentTexture();
    updateParchmentTexture(this.dirtyParchmentOverlay, {
      dirty: true,
      showGuides: false,
      spacingOk: false,
      itemPositions: [],
    });

    updateOvenLcd(this.lcdConvection, 'CONVECCIÓN', '170°C', 'M-BAJA', '#7ef09a', false);
    updateOvenLcd(this.lcdRapid, 'RÁPIDO', '180°C', '20%MW 60%AIR', '#5ce1e6', false);
    updateOvenLcd(this.lcdToaster, 'TOSTADOR', '160°C', '3:30', '#ffb74d', false);
    updateOvenLcd(this.lcdFridge, 'REFRIG.', '2°C', '0-4°C', '#5ce1e6', true);
    updateOvenLcd(this.lcdFreezer, 'CONGEL.', '-18°C', 'PEPS', '#5ce1e6', true);
    updateProbeLcd(this.lcdProbe, null, 'idle');

    // 2. Cargar todos los GLBs (Blender + Polyhaven + Tripo) en paralelo
    const [
      archGltf,
      heroGltf,
      lod1Gltf,
      cutGltf,
      fillingsGltf,
      vitrineGltf,
      coldGltf,
      convGltf,
      rapidGltf,
      toasterGltf,
      microGltf,
      trayGltf,
      rackGltf,
      tongsGltf,
      knifeGltf,
      sprayGltf,
      probeGltf,
      hygieneGltf,
      plateGltf,
      cupGltf,
      plantGltf,
      jarGltf,
      customerGltf,
    ] = await Promise.all([
      this.loader.loadGLB('./assets/models/blender/cafe_counter_arch.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_hero.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_lod1.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_cut.glb'),
      this.loader.loadGLB('./assets/models/blender/fillings.glb'),
      this.loader.loadGLB('./assets/models/blender/display_case.glb'),
      this.loader.loadGLB('./assets/models/blender/cold_unit.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_convection.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_rapid.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_toaster.glb'),
      this.loader.loadGLB('./assets/models/blender/microwave_trap.glb'),
      this.loader.loadGLB('./assets/models/blender/baking_tray.glb'),
      this.loader.loadGLB('./assets/models/blender/cooling_rack.glb'),
      this.loader.loadGLB('./assets/models/blender/tongs_and_stand.glb'),
      this.loader.loadGLB('./assets/models/blender/serrated_knife.glb'),
      this.loader.loadGLB('./assets/models/blender/spray_bottle.glb'),
      this.loader.loadGLB('./assets/models/blender/probe_thermometer.glb'),
      this.loader.loadGLB('./assets/models/blender/hygiene_and_waste.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/plate.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/espresso_cup.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/potted_plant.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/glass_jar.glb'),
      this.loader.tryLoadGLB('./assets/models/tripo/customer_animated.glb'),
    ]);

    // Extraer geometrías de croissants (conservando ambas primitivas corteza + miga alveolada en croissant_cut.glb!)
    heroGltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !this.heroCroissantGeo) {
        this.heroCroissantGeo = (o as THREE.Mesh).geometry.clone();
        prepareCroissantGeometry(this.heroCroissantGeo);
      }
    });
    lod1Gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !this.lod1CroissantGeo) {
        this.lod1CroissantGeo = (o as THREE.Mesh).geometry.clone();
        prepareCroissantGeometry(this.lod1CroissantGeo);
      }
    });
    const topObj = cutGltf.scene.getObjectByName('CroissantTopHalf');
    const botObj = cutGltf.scene.getObjectByName('CroissantBottomHalf');
    this.cutTopProto = (topObj ? topObj.clone(true) : new THREE.Mesh(this.heroCroissantGeo));
    this.cutBottomProto = (botObj ? botObj.clone(true) : new THREE.Mesh(this.heroCroissantGeo));
    for (const proto of [this.cutTopProto, this.cutBottomProto]) {
      proto.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          m.geometry = m.geometry.clone();
          prepareCroissantGeometry(m.geometry);
        }
      });
    }
    fillingsGltf.scene.children.forEach((ch) => {
      this.fillingTemplates.set(ch.name, ch.clone(true));
    });

    // 3. Montar arquitectura + fondo soleado ventana + rayos solares suaves
    this.setupArchitecture(archGltf.scene);
    this.setupWindowBackdropAndRays();

    // 4. Montar atrezo Polyhaven CC0 (alféizar: planta + 3 frascos; encimera: plato + taza)
    this.setupPolyhavenProps(plateGltf?.scene ?? null, cupGltf?.scene ?? null, plantGltf?.scene ?? null, jarGltf?.scene ?? null);

    // 5. Montar equipos Blender a escala real exacta
    this.setupVitrine(vitrineGltf.scene);
    this.setupColdUnit(coldGltf.scene);
    this.setupOvens(convGltf.scene, rapidGltf.scene, toasterGltf.scene, microGltf.scene);
    this.setupCounterTools(trayGltf.scene, rackGltf.scene, tongsGltf.scene, knifeGltf.scene, sprayGltf.scene, probeGltf.scene, hygieneGltf.scene);

    // 6. Montar cliente animado Tripo tras la ventana / terraza matinal
    if (customerGltf) {
      this.setupTripoCustomer(customerGltf.scene, customerGltf.animations);
    }

    // 7. Escena showcase inicial fiel a concepto-1.png (3 croissants en charola + 1 en rejilla)
    this.buildInitialShowcase();

    // 8. Fusión estática por material para garantizar <= 55 draw calls en 16:9 y 9:16 (60 FPS móvil!)
    this.optimizeStaticDrawCalls();
  }

  /**
   * Fusiona mallas estáticas no-animadas por material (reduciendo draw calls a <= 55 en 16:9
   * y <= 40 en 9:16), guardando previamente las hitboxes 3D de cada estación para raycasting táctil rápido.
   */
  private optimizeStaticDrawCalls(): void {
    const mergeTargets = new Set<string>([
      'CafeCounter',
      'BackWall',
      'OakWindowFrame',
      'DisplayCaseFrame',
      'ColdUnitBody',
      'OvenConvectionBody',
      'OvenRapidBody',
      'OvenToasterBody',
      'MicrowaveTrapBody',
      'BakingTrayMetal',
      'TongsStand',
      'CoolingRack',
      'WashStation',
      'HygieneLocker',
      'WasteBin',
      'ColdBowlHam',
      'ColdBowlCheese',
      'ColdBowlSalad',
      'LinenNapkin',
      'CuttingBoard',
      'GlovesDispenser',
      'DisplayCaseGlass',
      'OakWindowGlass',
    ]);

    this.root.updateMatrixWorld(true);

    // 1. Capturar hitboxes táctiles exactas de cada estación interactiva antes de fusionar mallas estáticas
    const stationBoxMap = new Map<string, THREE.Box3>();
    for (const obj of this.interactiveObjects) {
      const id = obj.userData.interactiveId as string | undefined;
      if (!id || id.startsWith('piece:') || id === 'dirty_tray') continue;
      const b = new THREE.Box3().setFromObject(obj);
      if (b.isEmpty()) continue;
      b.expandByScalar(0.012); // ligera holgura táctil móvil
      const prev = stationBoxMap.get(id);
      if (prev) prev.union(b);
      else stationBoxMap.set(id, b);
    }
    this.stationHitBoxes.length = 0;
    for (const [id, box] of stationBoxMap) {
      this.stationHitBoxes.push({ id, box });
    }

    // 2. Fusionar globalmente por material (colapsa ~28 draw calls en ~5 draw calls!)
    const buckets = new Map<THREE.Material, Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }>>();

    this.root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const m = o as THREE.Mesh;
      if ((m as THREE.InstancedMesh).isInstancedMesh) return;
      if (Array.isArray(m.material)) return;
      const pName = m.parent?.name || '';
      const rootHit = mergeTargets.has(m.name) || mergeTargets.has(pName) || m.userData.staticMergeable === true;
      if (!rootHit) return;
      if (this.dirtyTrayGroup && this.isDescendantOf(m, this.dirtyTrayGroup)) return;
      if (
        (this.vitrineDoorPivot && this.isDescendantOf(m, this.vitrineDoorPivot)) ||
        (this.convectionDoorPivot && this.isDescendantOf(m, this.convectionDoorPivot)) ||
        (this.rapidDoorPivot && this.isDescendantOf(m, this.rapidDoorPivot)) ||
        (this.toasterDoorPivot && this.isDescendantOf(m, this.toasterDoorPivot))
      ) {
        return;
      }
      if (
        m.name.includes('Lcd') ||
        m.name.includes('Door') ||
        m.name.includes('Drawer') ||
        m.name.includes('Heating') ||
        m.name.includes('Parchment') ||
        m.name.includes('Badge')
      ) {
        return;
      }

      const mat = m.material as THREE.Material;
      if ((mat as THREE.MeshStandardMaterial).transparent && mat !== this.glassMat) return;

      let g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      if (g.index) g = g.toNonIndexed();
      const keep = new Set(['position', 'normal', 'uv']);
      for (const attrName of Object.keys(g.attributes)) {
        if (!keep.has(attrName)) g.deleteAttribute(attrName);
      }
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      if (!g.getAttribute('uv')) {
        const cnt = g.getAttribute('position').count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
      }

      const list = buckets.get(mat) ?? [];
      list.push({ mesh: m, geo: g });
      buckets.set(mat, list);
    });

    for (const [mat, items] of buckets) {
      if (items.length < 2) {
        items.forEach((it) => it.geo.dispose());
        continue;
      }
      const merged = mergeGeometries(items.map((it) => it.geo), false);
      items.forEach((it) => it.geo.dispose());
      if (!merged) continue;
      const mergedMesh = new THREE.Mesh(merged, mat);
      mergedMesh.name = `MergedStatic_${mat.name || 'mat'}`;
      mergedMesh.castShadow = false;
      mergedMesh.receiveShadow = true;
      this.root.add(mergedMesh);
      for (const it of items) {
        it.mesh.visible = false;
      }
    }
  }

  private isDescendantOf(child: THREE.Object3D, ancestor: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = child;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  }

  private setupArchitecture(arch: THREE.Group): void {
    const group = arch.clone(true);
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const m = child as THREE.Mesh;
      const matName = (m.material as THREE.Material)?.name || '';
      if (matName.includes('OakWood')) {
        m.material = this.oakMat;
      } else if (matName.includes('OakTrim')) {
        m.material = this.oakDarkMat;
      } else if (matName.includes('VanillaTile')) {
        m.material = this.tileMat;
      } else if (matName.includes('CabinetHandle')) {
        m.material = this.steelMat;
      } else if (matName.includes('WindowGlass')) {
        m.material = this.glassMat;
      }
      if (m.name === 'CuttingBoard') {
        m.position.set(this.boardCenter.x, COUNTER_TOP_Y, this.boardCenter.z);
        m.scale.set(0.76, 0.9, 0.72);
        this.tagInteractive(m, 'cutting_board');
      }
      m.castShadow = false;
      m.receiveShadow = true;
    });
    this.root.add(group);
    this.anchors.set('cutting_board', new THREE.Vector3(this.boardCenter.x, COUNTER_TOP_Y + 0.06, this.boardCenter.z));
  }

  private setupWindowBackdropAndRays(): void {
    // Fondo soleado de calle europea detrás de la ventana (Z = -1.95 para que el cliente Tripo camine/espere delante del paisaje!)
    const backdropTex = createMorningWindowBackdrop();
    const backdropMat = new THREE.MeshBasicMaterial({ map: backdropTex });
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.8), backdropMat);
    backdrop.position.set(0.0, 1.72, -1.98);
    this.root.add(backdrop);

    // 2 haces de sol matinal aditivos ultra suaves entrando desde la ventana (cero post-procesado!)
    const rayCanvas = document.createElement('canvas');
    rayCanvas.width = 128;
    rayCanvas.height = 128;
    const rctx = rayCanvas.getContext('2d')!;
    const rg = rctx.createLinearGradient(0, 0, 128, 128);
    rg.addColorStop(0, 'rgba(255, 240, 200, 0.24)');
    rg.addColorStop(0.55, 'rgba(255, 232, 180, 0.10)');
    rg.addColorStop(1, 'rgba(255, 232, 180, 0)');
    rctx.fillStyle = rg;
    rctx.fillRect(0, 0, 128, 128);
    const rayTex = new THREE.CanvasTexture(rayCanvas);
    rayTex.colorSpace = THREE.SRGBColorSpace;

    const rayMat = new THREE.MeshBasicMaterial({
      map: rayTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const ray1 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.95), rayMat);
    ray1.position.set(-0.08, 1.38, -0.18);
    ray1.rotation.set(-0.32, 0.18, -0.35);
    this.root.add(ray1);
  }

  private setupPolyhavenProps(
    plateScene: THREE.Group | null,
    cupScene: THREE.Group | null,
    plantScene: THREE.Group | null,
    jarScene: THREE.Group | null
  ): void {
    // 1. Plato de servicio blanco despejado en (-0.46, 0.90, -0.02) igual a concepto-1.png
    const plateWrap = new THREE.Group();
    plateWrap.position.set(this.plateCenter.x, COUNTER_TOP_Y, this.plateCenter.z);
    if (plateScene) {
      const p = plateScene.clone(true);
      const box = new THREE.Box3().setFromObject(p);
      const size = box.getSize(new THREE.Vector3());
      const scale = 0.21 / Math.max(size.x, size.z, 0.01);
      p.scale.setScalar(scale);
      const box2 = new THREE.Box3().setFromObject(p);
      p.position.y -= box2.min.y;
      this.enableShadows(p, false, true);
      plateWrap.add(p);
    } else {
      const fallback = new THREE.Mesh(
        new THREE.CylinderGeometry(0.105, 0.082, 0.018, 24),
        new THREE.MeshStandardMaterial({ color: '#FAF8F5', roughness: 0.22 })
      );
      fallback.position.y = 0.009;
      plateWrap.add(fallback);
    }
    this.tagInteractive(plateWrap, 'plate');
    this.root.add(plateWrap);
    this.anchors.set('plate', new THREE.Vector3(this.plateCenter.x, COUNTER_TOP_Y + 0.09, this.plateCenter.z));

    // 2. Taza de espresso en esquina trasera derecha (sin shadow caster para ahorrar draw calls)
    if (cupScene) {
      const cup = cupScene.clone(true);
      const box = new THREE.Box3().setFromObject(cup);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.082 / Math.max(sz.x, sz.z, 0.01);
      cup.scale.setScalar(sc);
      const b2 = new THREE.Box3().setFromObject(cup);
      cup.position.set(0.46, COUNTER_TOP_Y - b2.min.y, -0.22);
      this.enableShadows(cup, false, true);
      this.root.add(cup);
    }

    // 3. Planta verde en maceta TERRACOTA cálida en alféizar izquierdo (igual a concepto-1.png!)
    const sillY = 1.182;
    const sillZ = -0.34;
    if (plantScene) {
      const plant = plantScene.clone(true);
      const box = new THREE.Box3().setFromObject(plant);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.23 / Math.max(sz.y, 0.01);
      plant.scale.setScalar(sc);
      const b2 = new THREE.Box3().setFromObject(plant);
      plant.position.set(-0.34, sillY - b2.min.y, sillZ);
      plant.updateMatrixWorld(true);
      // Identificar solo la maceta (malla con min.y más bajo y max.y más bajo que las hojas)
      const subMeshes: Array<{ mesh: THREE.Mesh; minY: number; maxY: number }> = [];
      plant.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const mb = new THREE.Box3().setFromObject(m);
          subMeshes.push({ mesh: m, minY: mb.min.y, maxY: mb.max.y });
          m.castShadow = false;
          m.receiveShadow = true;
        }
      });
      subMeshes.sort((a, b) => a.minY - b.minY);
      if (subMeshes.length >= 2) {
        // Solo el primero (maceta cerámica base) pasa a terracota; las hojas conservan su textura verde original Polyhaven!
        subMeshes[0].mesh.material = new THREE.MeshStandardMaterial({ color: '#C66E4B', roughness: 0.72 });
      }
      this.root.add(plant);
    }

    // 4. 3 frascos de vidrio instanciados en alféizar derecho (granos de café, azúcar, almendras — solo 3 draw calls!)
    const jarContents = [
      { x: 0.14, color: new THREE.Color('#472A18') }, // granos de café
      { x: 0.26, color: new THREE.Color('#F0E4CC') }, // azúcar
      { x: 0.38, color: new THREE.Color('#D5AD74') }, // almendras
    ];
    const fillGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.088, 12);
    const fillMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78 });
    const fillInst = new THREE.InstancedMesh(fillGeo, fillMat, 3);
    const dummy = new THREE.Object3D();

    let jarGlassGeo: THREE.BufferGeometry | null = null;
    let jarGlassMat: THREE.Material | null = null;
    let jarLidGeo: THREE.BufferGeometry | null = null;
    if (jarScene) {
      jarScene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(jarScene);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.148 / Math.max(sz.y, 0.01);
      jarScene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const g = m.geometry.clone();
          g.applyMatrix4(m.matrixWorld);
          g.scale(sc, sc, sc);
          g.translate(0, -box.min.y * sc, 0);
          if (m.name.toLowerCase().includes('cork')) {
            jarLidGeo = g;
          } else if (!jarGlassGeo) {
            jarGlassGeo = g;
            jarGlassMat = this.glassMat;
          }
        }
      });
    }

    const glassInst = jarGlassGeo && jarGlassMat ? new THREE.InstancedMesh(jarGlassGeo, jarGlassMat, 3) : null;
    const lidInst = jarLidGeo ? new THREE.InstancedMesh(jarLidGeo, this.steelMat, 3) : null;

    jarContents.forEach((jc, idx) => {
      dummy.position.set(jc.x, sillY, sillZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      glassInst?.setMatrixAt(idx, dummy.matrix);
      lidInst?.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(jc.x, sillY + 0.048, sillZ);
      dummy.updateMatrix();
      fillInst.setMatrixAt(idx, dummy.matrix);
      fillInst.setColorAt(idx, jc.color);
    });
    fillInst.instanceMatrix.needsUpdate = true;
    if (fillInst.instanceColor) fillInst.instanceColor.needsUpdate = true;
    this.root.add(fillInst);
    if (glassInst) {
      glassInst.instanceMatrix.needsUpdate = true;
      this.root.add(glassInst);
    }
    if (lidInst) {
      lidInst.instanceMatrix.needsUpdate = true;
      this.root.add(lidInst);
    }
  }

  private setupVitrine(vitrineScene: THREE.Group): void {
    const vitrine = vitrineScene.clone(true);
    vitrine.position.set(-0.80, COUNTER_TOP_Y, -0.06);
    vitrine.rotation.y = 0.14;
    vitrine.traverse((o) => {
      if (o.name === 'DoorPivot') this.vitrineDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (mn.includes('OakWood')) m.material = this.oakMat;
        else if (mn.includes('BrushedSteel')) m.material = this.steelMat;
        else if (mn.includes('CleanGlass')) m.material = this.glassMat;
        m.castShadow = m.name === 'DisplayCaseFrame';
        m.receiveShadow = true;
      }
    });

    // InstancedMesh de croissants dentro de la vitrina (arriba: Fresco; abajo: Día anterior) -> 2 draw calls para 6 piezas!
    const freshShader = createCroissantCrustMaterial();
    applyCroissantPreset(freshShader.uniforms, 'golden');
    this.vitrineInstancedFresh = new THREE.InstancedMesh(this.lod1CroissantGeo, freshShader.material, 3);
    this.vitrineInstancedFresh.castShadow = false;
    this.vitrineInstancedFresh.receiveShadow = true;

    const oldShader = createCroissantCrustMaterial();
    applyCroissantPreset(oldShader.uniforms, 'day_old');
    this.vitrineInstancedOld = new THREE.InstancedMesh(this.lod1CroissantGeo, oldShader.material, 3);
    this.vitrineInstancedOld.castShadow = false;
    this.vitrineInstancedOld.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const xs = [-0.11, 0.0, 0.11];
    for (let i = 0; i < 3; i++) {
      // Estante superior (Fresco del día, Y local = 0.212)
      dummy.position.set(xs[i], 0.212, (i === 1 ? 0.03 : -0.03));
      dummy.rotation.set(0, 0.18 * (i - 1), 0);
      dummy.scale.setScalar(0.86);
      dummy.updateMatrix();
      this.vitrineInstancedFresh.setMatrixAt(i, dummy.matrix);

      // Estante inferior (Día anterior, Y local = 0.035)
      dummy.position.set(xs[i], 0.035, (i === 1 ? -0.03 : 0.03));
      dummy.rotation.set(0, -0.15 * (i - 1), 0);
      dummy.scale.setScalar(0.86);
      dummy.updateMatrix();
      this.vitrineInstancedOld.setMatrixAt(i, dummy.matrix);
    }
    this.vitrineInstancedFresh.instanceMatrix.needsUpdate = true;
    this.vitrineInstancedOld.instanceMatrix.needsUpdate = true;
    vitrine.add(this.vitrineInstancedFresh);
    vitrine.add(this.vitrineInstancedOld);

    this.tagInteractive(vitrine, 'vitrine');
    this.root.add(vitrine);
    this.anchors.set('vitrine', new THREE.Vector3(-0.75, COUNTER_TOP_Y + 0.42, -0.06));
  }

  private setupColdUnit(coldScene: THREE.Group): void {
    const cold = coldScene.clone(true);
    cold.position.set(-0.80, 0.02, 0.07);
    cold.traverse((o) => {
      if (o.name === 'DrawerFridge') {
        this.freezerDrawer = o;
        this.tagInteractive(o, 'cold_freezer');
      } else if (o.name === 'DrawerFreezer') {
        this.fridgeDrawer = o;
        this.tagInteractive(o, 'cold_fridge');
      }
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        // Ponemos 2°C (Refrigeración) a la derecha del módulo para que sea exactamente lo visible en esquina inferior izquierda de concepto-1.png!
        if (m.name === 'LcdFridge') {
          m.material = this.lcdFreezer.material;
        } else if (m.name === 'LcdFreezer') {
          m.material = this.lcdFridge.material;
        } else if ((m.material as THREE.Material)?.name?.includes('BrushedSteel')) {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(cold, 'cold_fridge');
    this.root.add(cold);
    this.anchors.set('cold_fridge', new THREE.Vector3(-0.62, 0.78, 0.37));
    this.anchors.set('cold_freezer', new THREE.Vector3(-0.96, 0.78, 0.37));
  }

  private setupOvens(
    convScene: THREE.Group,
    rapidScene: THREE.Group,
    toasterScene: THREE.Group,
    microScene: THREE.Group
  ): void {
    // 1. Horno de Convección (Opción A) en (+0.76, 0.90, -0.04) — fiel al encuadre derecho de concepto-1.png!
    const conv = convScene.clone(true);
    conv.position.set(0.76, COUNTER_TOP_Y, -0.04);
    conv.rotation.y = -0.08;
    conv.scale.setScalar(0.94);
    conv.traverse((o) => {
      if (o.name === 'DoorPivot') this.convectionDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'LcdScreen') m.material = this.lcdConvection.material;
        else if (mn.includes('BrushedSteel')) m.material = this.steelMat;
        else if (mn.includes('OvenInterior')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#4c3824',
            roughness: 0.45,
            metalness: 0.6,
            emissive: new THREE.Color('#FFAA44'),
            emissiveIntensity: 0.95,
          });
        } else if (mn.includes('OvenGlass')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#1b1d20',
            roughness: 0.08,
            metalness: 0.12,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(conv, 'oven_convection');
    this.root.add(conv);
    this.anchors.set('oven_convection', new THREE.Vector3(0.76, COUNTER_TOP_Y + 0.44, 0.02));

    // 2. Horno Rápido Combinado (Opción B) en (+1.23, 0.90, -0.06) — sin colisión con Convección!
    const rapid = rapidScene.clone(true);
    rapid.position.set(1.23, COUNTER_TOP_Y, -0.06);
    rapid.rotation.y = -0.14;
    rapid.scale.setScalar(0.82);
    rapid.traverse((o) => {
      if (o.name === 'DoorPivot') this.rapidDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'LcdScreen') m.material = this.lcdRapid.material;
        else if ((m.material as THREE.Material)?.name?.includes('BrushedSteel')) m.material = this.steelMat;
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(rapid, 'oven_rapid');
    this.root.add(rapid);
    this.anchors.set('oven_rapid', new THREE.Vector3(1.22, COUNTER_TOP_Y + 0.48, -0.02));

    // 3. Horno Tostador / Air-Fryer (Opción C) en (+1.60, 0.90, 0.02) — totalmente separado del horno de convección!
    const toaster = toasterScene.clone(true);
    toaster.position.set(1.60, COUNTER_TOP_Y, 0.02);
    toaster.rotation.y = -0.24;
    toaster.scale.setScalar(0.88);
    toaster.traverse((o) => {
      if (o.name === 'DoorPivot') this.toasterDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'LcdScreen') m.material = this.lcdToaster.material;
        else if (m.name === 'HeatingElement') {
          this.toasterCoilMat = new THREE.MeshStandardMaterial({
            color: '#5a2b1c',
            roughness: 0.35,
            metalness: 0.6,
            emissive: new THREE.Color('#FF6B2B'),
            emissiveIntensity: 0.2,
          });
          m.material = this.toasterCoilMat;
        } else if (mn.includes('BrushedSteel')) {
          m.material = this.steelMat;
        } else if (mn.includes('ToasterGlass')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#202428',
            roughness: 0.08,
            transparent: true,
            opacity: 0.36,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(toaster, 'oven_toaster');
    this.root.add(toaster);
    this.anchors.set('oven_toaster', new THREE.Vector3(1.56, COUNTER_TOP_Y + 0.30, 0.06));

    // 4. Microondas convencional TRAMPA montado en repisa superior derecha (despejado bajo el HUD en móvil Hornos!)
    const micro = microScene.clone(true);
    micro.position.set(1.22, COUNTER_TOP_Y + 0.49, -0.24);
    micro.rotation.y = -0.10;
    micro.scale.setScalar(0.84);
    const forbidTex = createForbiddenMicrowaveTexture();
    const forbidMat = new THREE.MeshStandardMaterial({
      map: forbidTex,
      emissiveMap: forbidTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.55,
      roughness: 0.25,
    });
    micro.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'ForbiddenBadge') m.material = forbidMat;
        else if (mn.includes('BrushedSteel')) m.material = this.steelMat;
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });

    // Etiquetar y compartir materiales sólidos estáticos de los 4 hornos para mantener <= 60 draw calls también en vista Hornos
    const sharedOvenMat = new Map<string, THREE.MeshStandardMaterial>();
    for (const ovenGroup of [conv, rapid, toaster, micro]) {
      ovenGroup.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const m = o as THREE.Mesh;
        if (
          m.name.includes('Lcd') ||
          m.name.includes('Door') ||
          m.name.includes('Heating') ||
          m.name.includes('Badge') ||
          (this.convectionDoorPivot && this.isDescendantOf(m, this.convectionDoorPivot)) ||
          (this.rapidDoorPivot && this.isDescendantOf(m, this.rapidDoorPivot)) ||
          (this.toasterDoorPivot && this.isDescendantOf(m, this.toasterDoorPivot))
        ) {
          return;
        }
        if (Array.isArray(m.material)) return;
        const std = m.material as THREE.MeshStandardMaterial;
        if (std.transparent || std.map || std.emissiveMap) {
          if (m.material === this.steelMat) m.userData.staticMergeable = true;
          return;
        }
        if (std.isMeshStandardMaterial && std.emissiveIntensity === 0) {
          const key = `${std.color.getHexString()}_${std.roughness.toFixed(2)}_${std.metalness.toFixed(2)}`;
          const pooled = sharedOvenMat.get(key);
          if (pooled) m.material = pooled;
          else sharedOvenMat.set(key, std);
          m.userData.staticMergeable = true;
        }
      });
    }
    this.tagInteractive(micro, 'microwave');
    this.root.add(micro);
    this.anchors.set('microwave', new THREE.Vector3(1.14, COUNTER_TOP_Y + 0.56, -0.12));
  }

  private setupCounterTools(
    trayScene: THREE.Group,
    rackScene: THREE.Group,
    tongsScene: THREE.Group,
    knifeScene: THREE.Group,
    sprayScene: THREE.Group,
    probeScene: THREE.Group,
    hygieneScene: THREE.Group
  ): void {
    // 1. Charola limpia central con papel encerado y guías >= 3 cm (fiel a concepto-1.png)
    const cleanTray = trayScene.clone(true);
    cleanTray.position.set(this.trayCenter.x, COUNTER_TOP_Y, this.trayCenter.z);
    cleanTray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'ParchmentSheet') {
          m.material = new THREE.MeshStandardMaterial({
            map: this.parchmentOverlay.texture,
            roughness: 0.64,
            metalness: 0.0,
            envMapIntensity: 0.45,
          });
        } else {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.cleanTrayGroup = cleanTray;
    this.tagInteractive(cleanTray, 'clean_tray');
    this.root.add(cleanTray);
    this.anchors.set('clean_tray', new THREE.Vector3(this.trayCenter.x, COUNTER_TOP_Y + 0.09, this.trayCenter.z));

    // 2. Charola sucia con residuos quemados y grasa (NOM-251 Fase 0 -> oculta en showcase inicial, visible al iniciar Fase 0)
    const dirtyTray = trayScene.clone(true);
    dirtyTray.position.set(-0.08, COUNTER_TOP_Y + 0.002, -0.17);
    dirtyTray.rotation.y = 0.04;
    dirtyTray.scale.setScalar(0.68);
    dirtyTray.visible = false;
    dirtyTray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'ParchmentSheet') {
          m.material = new THREE.MeshStandardMaterial({
            map: this.dirtyParchmentOverlay.texture,
            roughness: 0.48,
            metalness: 0.0,
          });
        } else {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.dirtyTrayGroup = dirtyTray;
    this.tagInteractive(dirtyTray, 'dirty_tray');
    this.root.add(dirtyTray);
    this.anchors.set('dirty_tray', new THREE.Vector3(-0.08, COUNTER_TOP_Y + 0.08, -0.17));

    // 3. Rejilla metálica de reposo (derecha de la charola, junto al horno como concepto-1.png)
    const rack = rackScene.clone(true);
    rack.position.set(this.rackCenter.x, COUNTER_TOP_Y, this.rackCenter.z);
    rack.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).material = this.steelMat;
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    this.tagInteractive(rack, 'rack');
    this.root.add(rack);
    this.anchors.set('rack', new THREE.Vector3(this.rackCenter.x, COUNTER_TOP_Y + 0.11, this.rackCenter.z));

    // 4. Pinzas + soporte + caja de guantes (guantes junto al lavabo para dejar centro limpio como concepto-1.png!)
    tongsScene.children.forEach((orig) => {
      const c = orig.clone(true);
      this.enableShadows(c, false, true);
      if (c.name === 'SteelTongs' || c.name === 'TongsStand') {
        c.position.set(0.20, COUNTER_TOP_Y, 0.21);
        c.rotation.y = -0.68;
        c.traverse((m) => {
          if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).material = this.steelMat;
        });
        if (c.name === 'SteelTongs') this.tongsObj = c;
        this.tagInteractive(c, 'tongs');
        this.root.add(c);
      } else if (c.name === 'GlovesDispenser') {
        c.position.set(-0.98, COUNTER_TOP_Y, 0.16);
        c.rotation.y = 0.22;
        c.scale.setScalar(0.82);
        this.tagInteractive(c, 'gloves');
        this.root.add(c);
      }
    });
    this.anchors.set('tongs', new THREE.Vector3(0.20, COUNTER_TOP_Y + 0.07, 0.21));
    this.anchors.set('gloves', new THREE.Vector3(-0.98, COUNTER_TOP_Y + 0.09, 0.16));

    // 5. Cuchillo de sierra apoyado horizontalmente bien dentro de la encimera sobre la tabla compacta
    const knife = knifeScene.clone(true);
    knife.position.set(-0.46, COUNTER_TOP_Y + 0.016, 0.22);
    knife.rotation.y = Math.PI * 0.44;
    knife.scale.setScalar(0.84);
    this.enableShadows(knife, false, true);
    this.knifeObj = knife;
    this.tagInteractive(knife, 'knife');
    this.root.add(knife);
    this.anchors.set('knife', new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.06, 0.22));

    // 6. Atomizador de agua purificada (detrás de pinzas igual a concepto-1.png!)
    const spray = sprayScene.clone(true);
    spray.position.set(0.18, COUNTER_TOP_Y, -0.05);
    spray.rotation.y = 0.28;
    spray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (mn.includes('ClearBottle')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#E8F4F8',
            roughness: 0.1,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          });
        } else if (mn.includes('PurifiedWater')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#CBE7F5',
            roughness: 0.08,
            transparent: true,
            opacity: 0.56,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.sprayBottleObj = spray;
    this.tagInteractive(spray, 'spray');
    this.root.add(spray);
    this.anchors.set('spray', new THREE.Vector3(0.18, COUNTER_TOP_Y + 0.21, -0.05));

    // 7. Termómetro digital con sonda separado limpiamente bajo la rejilla, con pantalla LCD mirando hacia arriba
    const probe = probeScene.clone(true);
    probe.position.copy(this.probeHomePos);
    probe.rotation.set(-Math.PI * 0.5, 0, Math.PI * 0.48);
    probe.scale.setScalar(0.82);
    probe.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'LcdProbe') m.material = this.lcdProbe.material;
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.probeObj = probe;
    this.tagInteractive(probe, 'probe');
    this.root.add(probe);
    this.anchors.set('probe', new THREE.Vector3(0.47, COUNTER_TOP_Y + 0.06, 0.23));

    // 8. Higiene NOM-251 (lavabo, casillero), insertos fríos, paño de lino y cubo de merma
    hygieneScene.children.forEach((orig) => {
      const c = orig.clone(true);
      this.enableShadows(c, false, true);
      if (c.name === 'WashStation') {
        c.position.set(-1.05, COUNTER_TOP_Y, -0.08);
        this.tagInteractive(c, 'wash');
        this.root.add(c);
        this.anchors.set('wash', new THREE.Vector3(-1.05, COUNTER_TOP_Y + 0.22, -0.08));
      } else if (c.name === 'HygieneLocker') {
        c.position.set(-1.12, COUNTER_TOP_Y + 0.24, -0.32);
        this.tagInteractive(c, 'locker');
        this.root.add(c);
        this.anchors.set('locker', new THREE.Vector3(-1.12, COUNTER_TOP_Y + 0.54, -0.32));
      } else if (c.name === 'ColdBowlHam') {
        c.position.set(-0.54, COUNTER_TOP_Y, -0.22);
        c.scale.setScalar(0.85);
        this.tagInteractive(c, 'cold_bowls');
        this.root.add(c);
      } else if (c.name === 'ColdBowlCheese') {
        c.position.set(-0.44, COUNTER_TOP_Y, -0.23);
        c.scale.setScalar(0.85);
        this.tagInteractive(c, 'cold_bowls');
        this.root.add(c);
      } else if (c.name === 'ColdBowlSalad') {
        c.position.set(-0.34, COUNTER_TOP_Y, -0.22);
        c.scale.setScalar(0.85);
        this.tagInteractive(c, 'cold_bowls');
        this.root.add(c);
      } else if (c.name === 'LinenNapkin') {
        c.position.set(this.plateCenter.x, COUNTER_TOP_Y + 0.015, this.plateCenter.z);
        c.rotation.y = 0.22;
        this.root.add(c);
      } else if (c.name === 'WasteBin') {
        c.position.set(1.18, 0.02, 0.44);
        this.tagInteractive(c, 'waste_bin');
        this.root.add(c);
        this.anchors.set('waste_bin', new THREE.Vector3(1.18, 0.42, 0.44));
      }
    });
    this.anchors.set('cold_bowls', new THREE.Vector3(-0.44, COUNTER_TOP_Y + 0.09, -0.22));
  }

  private setupTripoCustomer(sceneObj: THREE.Group, animations: THREE.AnimationClip[]): void {
    const customer = sceneObj;
    const box = new THREE.Box3().setFromObject(customer);
    const sz = box.getSize(new THREE.Vector3());
    const targetHeight = 1.56;
    const sc = targetHeight / Math.max(sz.y, 0.01);
    customer.scale.setScalar(sc);

    // Colocar al cliente en el panel izquierdo de la ventana sin que el montante central tape su rostro!
    const b2 = new THREE.Box3().setFromObject(customer);
    this.customerBaseY = 0.01 - b2.min.y;
    customer.position.set(-0.34, this.customerBaseY, -1.65);
    customer.rotation.y = -1.15;
    customer.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    this.root.add(customer);
    this.customerGroup = customer;

    if (animations && animations.length > 0) {
      this.customerMixer = new THREE.AnimationMixer(customer);
      const action = this.customerMixer.clipAction(animations[0]);
      action.timeScale = 0.78;
      action.play();
    }
  }

  /**
   * Escena representativa inicial (InstancedMesh = 1 solo draw call para los 4 croissants!):
   * 3 croissants dorados en diagonal sobre la charola (>= 3 cm) + 1 en rejilla echando vapor (concepto-1.png).
   */
  private buildInitialShowcase(): void {
    const slots = [
      { pos: new THREE.Vector3(this.trayCenter.x - 0.112, this.trayCenter.y, this.trayCenter.z - 0.008), rot: 0.62 },
      { pos: new THREE.Vector3(this.trayCenter.x + 0.0, this.trayCenter.y, this.trayCenter.z + 0.004), rot: 0.56 },
      { pos: new THREE.Vector3(this.trayCenter.x + 0.112, this.trayCenter.y, this.trayCenter.z + 0.014), rot: 0.58 },
      { pos: new THREE.Vector3(this.rackCenter.x, this.rackCenter.y, this.rackCenter.z), rot: -0.32 },
    ];

    const shared = createCroissantCrustMaterial();
    applyCroissantPreset(shared.uniforms, 'golden');
    const inst = new THREE.InstancedMesh(this.heroCroissantGeo, shared.material, slots.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    slots.forEach((s, idx) => {
      dummy.position.copy(s.pos);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    this.showcaseGroup.add(inst);
  }

  setShowcaseMode(visible: boolean): void {
    this.showcaseVisible = visible;
    this.showcaseGroup.visible = visible;
  }

  triggerSprayAnimation(targetPos: THREE.Vector3): void {
    this.sprayAnimTimer = 0.55;
    this.particles.burstSpray(targetPos);
  }

  triggerProbeAnimation(targetPos: THREE.Vector3, tempC: number, passed: boolean): void {
    this.probeAnimTimer = 1.45;
    this.probeTargetPos.copy(targetPos);
    updateProbeLcd(this.lcdProbe, tempC, passed ? 'ok' : 'low');
  }

  triggerCutAnimation(): void {
    this.cutAnimTimer = 0.55;
  }

  triggerCustomerReaction(): void {
    this.customerReactionTimer = 1.6;
  }

  triggerSparkleAt(stationOrPos: string | THREE.Vector3): void {
    const pos =
      typeof stationOrPos === 'string'
        ? this.anchors.get(stationOrPos) ?? this.plateCenter
        : stationOrPos;
    this.particles.burstSparkles(pos);
  }

  setDraggingPiece(pieceId: string | null, worldPos?: THREE.Vector3): void {
    this.draggingPieceId = pieceId;
    if (pieceId && worldPos) {
      const vis = this.pieceVisuals.get(pieceId);
      if (vis) {
        // Levitación táctil +0.08 m con blob shadow debajo (GDD 6.3)
        vis.targetPos.set(worldPos.x, COUNTER_TOP_Y + 0.08, worldPos.z);
        vis.blobShadow.visible = true;
        vis.blobShadow.position.y = -(vis.group.position.y - COUNTER_TOP_Y - 0.004);
      }
    }
  }

  getPieceWorldPos(pieceId: string): THREE.Vector3 | null {
    const vis = this.pieceVisuals.get(pieceId);
    return vis ? vis.group.position.clone() : null;
  }

  private getOrCreatePieceVisual(piece: CroissantPiece): ActivePieceVisual {
    const existing = this.pieceVisuals.get(piece.id);
    if (existing) return existing;

    const group = new THREE.Group();
    group.name = `Piece_${piece.id}`;
    const { material, uniforms } = createCroissantCrustMaterial();

    const wholeMesh = new THREE.Mesh(this.heroCroissantGeo, material);
    wholeMesh.castShadow = true;
    wholeMesh.receiveShadow = true;
    group.add(wholeMesh);

    const cutGroup = new THREE.Group();
    const topHalf = this.cutTopProto.clone(true);
    const bottomHalf = this.cutBottomProto.clone(true);
    for (const half of [topHalf, bottomHalf]) {
      half.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const mn = ((m.material as THREE.Material)?.name || '').toLowerCase();
          m.material = mn.includes('crumb') ? this.crumbMat : material;
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
    }
    cutGroup.add(bottomHalf, topHalf);
    cutGroup.visible = false;
    group.add(cutGroup);

    // Clonar los rellenos posibles (sin shadow caster para no duplicar draw calls)
    const fillings = new Map<string, THREE.Object3D>();
    this.fillingTemplates.forEach((tmpl, key) => {
      const clone = tmpl.clone(true);
      clone.visible = false;
      this.enableShadows(clone, false, true);
      group.add(clone);
      fillings.set(key, clone);
    });

    // Blob shadow compartida para feedback táctil al arrastrar
    const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
    blobShadow.rotation.x = -Math.PI * 0.5;
    blobShadow.visible = false;
    group.add(blobShadow);

    this.tagInteractive(group, `piece:${piece.id}`);
    this.root.add(group);

    const vis: ActivePieceVisual = {
      id: piece.id,
      group,
      wholeMesh,
      cutGroup,
      topHalf,
      bottomHalf,
      uniforms,
      fillings,
      blobShadow,
      targetPos: this.trayCenter.clone(),
      targetRotY: 0.2,
      targetTiltX: 0,
    };
    group.position.copy(vis.targetPos);
    this.pieceVisuals.set(piece.id, vis);
    return vis;
  }

  private resolveVisualPreset(piece: CroissantPiece): CroissantVisualPreset {
    if (piece.soggy || piece.qualityState === 'gomoso') return 'soggy';
    if (piece.burntTips || piece.qualityState === 'quemado') return 'burnt';
    if (
      piece.qualityState === 'optimo' ||
      piece.qualityState === 'listo_para_reposo' ||
      piece.hasCompletedThermalCycle
    ) {
      return 'golden';
    }
    if (piece.origin === 'congelado') return 'frozen';
    if (piece.origin === 'refrigerado') return 'refrigerated';
    if (piece.origin === 'dia_anterior' || piece.dry || piece.qualityState === 'caducado') {
      return 'day_old';
    }
    return 'fresh';
  }

  /**
   * Sincroniza la escena 3D con el snapshot actual de POEEngine
   * (posiciones de piezas, estados de shader, displays LCD, papel encerado, puertas).
   */
  syncFromSnapshot(snap: POESnapshot): void {
    // 1. Charola sucia visible solo durante Fase 0 activa (oculta en showcase inicial para fidelidad a concepto-1.png)
    if (this.dirtyTrayGroup) {
      this.dirtyTrayGroup.visible = !this.showcaseVisible && snap.phase === 'apertura' && !snap.hygiene.dirtyTrayRemoved;
    }

    // 2. Actualizar stock visual de vitrina (InstancedMesh)
    if (this.vitrineInstancedFresh) {
      this.vitrineInstancedFresh.count = Math.min(3, Math.max(0, snap.vitrine.stock.fresco));
    }
    if (this.vitrineInstancedOld) {
      this.vitrineInstancedOld.count = Math.min(3, Math.max(0, snap.vitrine.stock.dia_anterior));
    }

    // 3. Actualizar LCDs de equipos
    const convSlot = snap.ovenSlots.find((s) => s.equipment === 'conveccion' && !s.completed);
    if (convSlot) {
      const rem = Math.max(0, Math.ceil(convSlot.targetPoeS - convSlot.poeElapsedS));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, '0');
      const cfg = convSlot.config as { temperatureC?: number };
      updateOvenLcd(this.lcdConvection, 'HORNEANDO', `${cfg.temperatureC ?? 170}°C`, `${mm}:${ss}`, '#ffb74d', true);
    } else {
      const doneConv = snap.ovenSlots.find((s) => s.equipment === 'conveccion' && s.completed);
      updateOvenLcd(
        this.lcdConvection,
        doneConv ? 'LISTO!' : 'CONVECCIÓN',
        '170°C',
        doneConv ? '0:00 ✓' : 'M-BAJA',
        '#7ef09a',
        Boolean(doneConv)
      );
    }

    const rapidSlot = snap.ovenSlots.find((s) => s.equipment === 'horno_rapido' && !s.completed);
    if (rapidSlot) {
      const rem = Math.max(0, Math.ceil(rapidSlot.targetPoeS - rapidSlot.poeElapsedS));
      updateOvenLcd(this.lcdRapid, 'PANADERÍA', `00:${String(rem).padStart(2, '0')}`, '180°C 20/60%', '#5ce1e6', true);
    } else {
      updateOvenLcd(this.lcdRapid, 'RÁPIDO', '180°C', '20%MW 60%AIR', '#5ce1e6', false);
    }

    const toastSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);
    if (toastSlot) {
      const rem = Math.max(0, Math.ceil(toastSlot.targetPoeS - toastSlot.poeElapsedS));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, '0');
      const alert = toastSlot.min3AlertTriggered && !toastSlot.min3Watched;
      updateOvenLcd(
        this.lcdToaster,
        alert ? '⚠ MIN 3!' : 'TOSTADOR',
        `${mm}:${ss}`,
        alert ? 'VIGILAR' : '160°C',
        alert ? '#ff5c5c' : '#ffb74d',
        true
      );
    } else {
      updateOvenLcd(this.lcdToaster, 'TOSTADOR', '160°C', '3:30', '#ffb74d', false);
    }

    // 4. Actualizar papel encerado de la charola limpia (guías verdes/rojas >= 3 cm!)
    const trayPieces = snap.pieces.filter((p) => p.location === 'charola');
    const itemPositions = trayPieces.map((p) => {
      const px = p.trayPosition?.x ?? 0;
      const pz = p.trayPosition?.z ?? 0;
      const u = THREE.MathUtils.clamp((px + 0.182) / 0.364, 0.08, 0.92);
      const v = THREE.MathUtils.clamp((pz + 0.132) / 0.264, 0.08, 0.92);
      const violated =
        snap.traySpacing.edgeViolations.includes(p.id) ||
        snap.traySpacing.pairs.some((pr) => !pr.valid && (pr.aId === p.id || pr.bId === p.id));
      return { u, v, ok: !violated };
    });
    updateParchmentTexture(this.parchmentOverlay, {
      dirty: false,
      showGuides: true,
      spacingOk: snap.traySpacing.valid,
      itemPositions,
    });

    // 5. Sincronizar todos los croissants activos (ocultando piezas de órdenes ya entregadas para no apilarlas en el plato)
    const completedOrderIds = new Set(
      snap.orders.filter((o) => o.status === 'completada').map((o) => o.orderId)
    );
    const liveIds = new Set<string>();
    const rackPieces = snap.pieces.filter((p) => p.location === 'rejilla');
    const platePieces = snap.pieces.filter(
      (p) => p.location === 'plato' && !(p.orderId !== null && completedOrderIds.has(p.orderId))
    );
    const expositorPieces = snap.pieces.filter((p) => p.location === 'expositor');

    for (const piece of snap.pieces) {
      if (
        piece.location === 'merma' ||
        piece.location === 'vitrina' ||
        (piece.location === 'plato' && piece.orderId !== null && completedOrderIds.has(piece.orderId))
      ) {
        continue;
      }
      liveIds.add(piece.id);
      const isNew = !this.pieceVisuals.has(piece.id);
      const vis = this.getOrCreatePieceVisual(piece);
      vis.group.visible = piece.location !== 'horno';

      // Aspecto shader (4 estados)
      applyCroissantPreset(vis.uniforms, this.resolveVisualPreset(piece), piece.wetness);

      // Forma entera vs cortada longitudinalmente
      const isCut = piece.cutStyle === 'cortado_longitudinal';
      vis.wholeMesh.visible = !isCut;
      vis.cutGroup.visible = isCut;
      // Si tiene relleno, levantar sutilmente la tapa superior para lucir el interior alveolado + relleno (concepto-2.png!)
      const hasFill = piece.fillingVariant !== 'ninguno';
      vis.topHalf.position.y = isCut ? (hasFill ? 0.011 : 0.002) : 0;
      vis.topHalf.rotation.x = isCut && hasFill ? -0.14 : 0;

      // Rellenos 3D
      vis.fillings.forEach((f) => {
        f.visible = false;
      });
      if (piece.fillingVariant === 'jamon_queso') {
        vis.fillings.get('FillingHam') && (vis.fillings.get('FillingHam')!.visible = true);
        vis.fillings.get('FillingColdCheese') && (vis.fillings.get('FillingColdCheese')!.visible = true);
      } else if (piece.fillingVariant === 'ensalada') {
        vis.fillings.get('FillingSalad') && (vis.fillings.get('FillingSalad')!.visible = true);
      } else if (piece.fillingVariant === 'queso_gratinar') {
        vis.fillings.get('FillingMeltedCheese') && (vis.fillings.get('FillingMeltedCheese')!.visible = true);
      } else if (piece.fillingVariant === 'chocolate') {
        vis.fillings.get('FillingChocolate') && (vis.fillings.get('FillingChocolate')!.visible = true);
      } else if (piece.fillingVariant === 'almendra') {
        vis.fillings.get('FillingAlmond') && (vis.fillings.get('FillingAlmond')!.visible = true);
      }

      // Posición objetivo según estación (si no se está arrastrando)
      if (this.draggingPieceId !== piece.id) {
        vis.blobShadow.visible = false;
        vis.targetTiltX = 0;

        if (piece.location === 'charola') {
          const lx = piece.trayPosition?.x ?? 0;
          const lz = piece.trayPosition?.z ?? 0;
          vis.targetPos.set(this.trayCenter.x + lx, this.trayCenter.y, this.trayCenter.z + lz);
          vis.targetRotY = piece.trayPosition?.rotationY ?? 0.35;
        } else if (piece.location === 'tabla_corte') {
          vis.targetPos.set(this.boardCenter.x, this.boardCenter.y, this.boardCenter.z);
          vis.targetRotY = 0.05;
        } else if (piece.location === 'rejilla') {
          const idx = Math.max(0, rackPieces.findIndex((p) => p.id === piece.id));
          const offX = rackPieces.length > 1 ? (idx - 0.5) * 0.13 : 0;
          vis.targetPos.set(this.rackCenter.x + offX, this.rackCenter.y, this.rackCenter.z);
          vis.targetRotY = -0.22;
        } else if (piece.location === 'plato') {
          const idx = Math.max(0, platePieces.findIndex((p) => p.id === piece.id));
          const offX = platePieces.length > 1 ? (idx - 0.5) * 0.075 : 0;
          vis.targetPos.set(this.plateCenter.x + offX, this.plateCenter.y, this.plateCenter.z);
          vis.targetRotY = 0.12;
        } else if (piece.location === 'expositor') {
          // Fase 2: Pieza A (izquierda en tabla/charola) y Pieza B (>15 min a la derecha)
          const idx = Math.max(0, expositorPieces.findIndex((p) => p.id === piece.id));
          const exX = piece.auditId === 'pieza_a' ? -0.22 : piece.auditId === 'pieza_b' ? 0.04 : -0.1 + idx * 0.22;
          vis.targetPos.set(exX, this.trayCenter.y, this.trayCenter.z);
          vis.targetRotY = 0.15;
          // Inclinación sutil al inspeccionar la base en Fase 2
          vis.targetTiltX = piece.inspectedBase ? -0.42 : 0;
        }

        if (isNew) {
          vis.group.position.copy(vis.targetPos);
          vis.group.rotation.y = vis.targetRotY;
        }
      }
    }

    // Ocultar/limpiar visuales que ya fueron servidas o descartadas
    for (const [id, vis] of this.pieceVisuals) {
      if (!liveIds.has(id)) {
        vis.group.visible = false;
      }
    }
  }

  update(dt: number, snap: POESnapshot): void {
    const safeDt = Math.min(dt, 0.08);
    const lerpK = 1 - Math.exp(-10 * safeDt);

    // 1. Puertas animadas (vitrina, cajones frío, hornos)
    if (this.vitrineDoorPivot) {
      const targetAngle = snap.vitrine.isOpen ? -1.42 : 0;
      this.vitrineDoorPivot.rotation.y = THREE.MathUtils.lerp(this.vitrineDoorPivot.rotation.y, targetAngle, lerpK);
    }
    if (this.fridgeDrawer) {
      const tz = snap.coldStorage.fridgeDoorOpen ? 0.44 : 0.304;
      this.fridgeDrawer.position.z = THREE.MathUtils.lerp(this.fridgeDrawer.position.z, tz, lerpK);
    }
    if (this.freezerDrawer) {
      const tz = snap.coldStorage.freezerDoorOpen ? 0.44 : 0.304;
      this.freezerDrawer.position.z = THREE.MathUtils.lerp(this.freezerDrawer.position.z, tz, lerpK);
    }

    const convActive = snap.ovenSlots.some((s) => s.equipment === 'conveccion' && !s.completed);
    const rapidActive = snap.ovenSlots.some((s) => s.equipment === 'horno_rapido' && !s.completed);
    const toasterSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);

    if (this.convectionDoorPivot) {
      const a = convActive ? 0 : 0.04;
      this.convectionDoorPivot.rotation.x = THREE.MathUtils.lerp(this.convectionDoorPivot.rotation.x, a, lerpK);
    }
    if (this.rapidDoorPivot) {
      const a = rapidActive ? 0 : 0.02;
      this.rapidDoorPivot.rotation.x = THREE.MathUtils.lerp(this.rapidDoorPivot.rotation.x, a, lerpK);
    }
    if (this.toasterDoorPivot) {
      const a = toasterSlot ? 0 : 0.04;
      this.toasterDoorPivot.rotation.x = THREE.MathUtils.lerp(this.toasterDoorPivot.rotation.x, a, lerpK);
    }

    // 2. Resistencias incandescentes del tostador al Min 3 (#FF6B2B)
    if (this.toasterCoilMat) {
      const min3 = Boolean(toasterSlot && toasterSlot.min3AlertTriggered && !toasterSlot.min3Watched);
      const targetEmit = min3
        ? 2.8 + Math.sin(performance.now() * 0.018) * 1.1
        : toasterSlot
          ? 1.15
          : 0.15;
      this.toasterCoilMat.emissiveIntensity = THREE.MathUtils.lerp(
        this.toasterCoilMat.emissiveIntensity,
        targetEmit,
        lerpK
      );
      if (min3 && Math.random() < 0.25) {
        this.particles.emitToasterGlow(new THREE.Vector3(1.06, COUNTER_TOP_Y, 0.20));
      }
    }

    // 3. Animación de croissants activos + vapor cálido sobre rejilla / showcase
    for (const vis of this.pieceVisuals.values()) {
      if (!vis.group.visible) continue;
      vis.group.position.lerp(vis.targetPos, lerpK);
      vis.group.rotation.y = THREE.MathUtils.lerp(vis.group.rotation.y, vis.targetRotY, lerpK);
      vis.group.rotation.x = THREE.MathUtils.lerp(vis.group.rotation.x, vis.targetTiltX, lerpK);
    }

    if (this.showcaseVisible) {
      this.particles.emitSteamAt(this.showcaseSteamPos, safeDt);
    } else {
      const steamingPiece = snap.pieces.find(
        (p) => p.location === 'rejilla' || (p.location === 'plato' && p.hasCompletedThermalCycle)
      );
      if (steamingPiece) {
        const vis = this.pieceVisuals.get(steamingPiece.id);
        if (vis && vis.group.visible) {
          this.particles.emitSteamAt(vis.group.position, safeDt);
        }
      }
    }

    // 4. Animaciones efímeras de utensilios (atomizador, sonda, cuchillo)
    if (this.sprayBottleObj) {
      if (this.sprayAnimTimer > 0) {
        this.sprayAnimTimer = Math.max(0, this.sprayAnimTimer - safeDt);
        const s = Math.sin((this.sprayAnimTimer / 0.55) * Math.PI);
        this.sprayBottleObj.position.set(
          THREE.MathUtils.lerp(0.18, this.trayCenter.x + 0.12, s),
          COUNTER_TOP_Y + 0.09 * s,
          THREE.MathUtils.lerp(-0.05, this.trayCenter.z, s)
        );
        this.sprayBottleObj.rotation.z = 0.28 * s;
      } else {
        this.sprayBottleObj.position.lerp(new THREE.Vector3(0.18, COUNTER_TOP_Y, -0.05), lerpK);
        this.sprayBottleObj.rotation.z = THREE.MathUtils.lerp(this.sprayBottleObj.rotation.z, 0, lerpK);
      }
    }

    if (this.probeObj) {
      if (this.probeAnimTimer > 0) {
        this.probeAnimTimer = Math.max(0, this.probeAnimTimer - safeDt);
        const p = this.probeTargetPos.clone().add(new THREE.Vector3(0, 0.025, 0));
        this.probeObj.position.lerp(p, lerpK * 1.4);
        this.probeObj.rotation.set(0.24, -0.15, -0.32);
      } else {
        this.probeObj.position.lerp(this.probeHomePos, lerpK);
        this.probeObj.rotation.x = THREE.MathUtils.lerp(this.probeObj.rotation.x, -Math.PI * 0.5, lerpK);
        this.probeObj.rotation.y = THREE.MathUtils.lerp(this.probeObj.rotation.y, 0, lerpK);
        this.probeObj.rotation.z = THREE.MathUtils.lerp(this.probeObj.rotation.z, Math.PI * 0.48, lerpK);
      }
    }

    if (this.knifeObj) {
      if (this.cutAnimTimer > 0) {
        this.cutAnimTimer = Math.max(0, this.cutAnimTimer - safeDt);
        const w = Math.sin(this.cutAnimTimer * 28) * 0.03;
        this.knifeObj.position.set(this.boardCenter.x + w, COUNTER_TOP_Y + 0.045, this.boardCenter.z);
      } else {
        this.knifeObj.position.lerp(new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.016, 0.22), lerpK);
      }
    }

    // Brillo sutil en pinzas si están equipadas
    if (this.tongsObj) {
      const raised = snap.hygiene.utensilEquipped === 'pinzas' && snap.activeToolMode === 'pinzas';
      const ty = raised ? COUNTER_TOP_Y + 0.025 : COUNTER_TOP_Y;
      this.tongsObj.position.y = THREE.MathUtils.lerp(this.tongsObj.position.y, ty, lerpK);
    }

    // 5. Personaje animado Tripo
    if (this.customerMixer) {
      this.customerMixer.update(safeDt);
    }
    if (this.customerGroup && this.customerReactionTimer > 0) {
      this.customerReactionTimer = Math.max(0, this.customerReactionTimer - safeDt);
      const bob = Math.sin(this.customerReactionTimer * 8) * 0.025;
      this.customerGroup.position.y = this.customerBaseY + Math.max(0, bob);
    } else if (this.customerGroup) {
      this.customerGroup.position.y = THREE.MathUtils.lerp(this.customerGroup.position.y, this.customerBaseY, lerpK);
    }

    this.particles.update(safeDt);
  }
}
