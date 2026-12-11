import * as THREE from 'three';

export type CameraZone =
  | 'default'
  | 'cold'
  | 'counter'
  | 'ovens'
  | 'wash'
  | 'tray'
  | 'cutting'
  | 'probe'
  | 'audit';

export interface CameraTarget {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

export interface RenderMetrics {
  drawCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  fps: number;
  frameTimeMs: number;
  width: number;
  height: number;
  isPortrait: boolean;
  panX: number;
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;

  private isPortrait = false;
  private panX = -0.05;
  private targetPanX = -0.05;
  private focusZone: CameraZone = 'default';
  private focusOverride: CameraTarget | null = null;

  private readonly currentPos = new THREE.Vector3(0.0, 1.48, 1.18);
  private readonly currentLook = new THREE.Vector3(0.0, 0.96, 0.0);
  private readonly desiredPos = new THREE.Vector3(0.0, 1.48, 1.18);
  private readonly desiredLook = new THREE.Vector3(0.0, 0.96, 0.0);

  private frameCount = 0;
  private fpsAccum = 0;
  private lastFps = 60;
  private lastFrameMs = 16.6;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#FAF3E6');
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.05, 25.0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);

    // 1. Luz direccional solar matinal (#FFF1D6, intensidad 2.85, elevación 33°, azimut -38° entrando por la ventana)
    this.sunLight = new THREE.DirectionalLight('#FFF1D6', 2.85);
    const elev = THREE.MathUtils.degToRad(33);
    const azim = THREE.MathUtils.degToRad(-38);
    const dist = 3.2;
    this.sunLight.position.set(
      Math.sin(azim) * Math.cos(elev) * dist,
      0.9 + Math.sin(elev) * dist,
      -Math.cos(azim) * Math.cos(elev) * dist
    );
    this.sunLight.target.position.set(0.18, 0.9, 0.14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.left = -1.45;
    this.sunLight.shadow.camera.right = 1.45;
    this.sunLight.shadow.camera.top = 1.05;
    this.sunLight.shadow.camera.bottom = -1.05;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 6.5;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2. Luz hemisférica cálida (#FFF8EA / #CBA070, intensidad 0.72)
    this.hemiLight = new THREE.HemisphereLight('#FFF8EA', '#CBA070', 0.72);
    this.scene.add(this.hemiLight);

    // 3. Relleno frontal sutil sin sombras para mantener calidez y contraste tipo concepto-1.png
    const frontFill = new THREE.DirectionalLight('#FFF6E6', 0.28);
    frontFill.position.set(0.25, 1.85, 2.2);
    this.scene.add(frontFill);

    this.resize(window.innerWidth, window.innerHeight);
  }

  setEnvironment(envTexture: THREE.Texture | null): void {
    if (envTexture) {
      this.scene.environment = envTexture;
      this.scene.environmentIntensity = 0.85;
    }
  }

  resize(width: number, height: number): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const aspect = safeW / safeH;
    this.isPortrait = aspect < 0.85;

    if (this.isPortrait) {
      // 9:16 portrait: FOV vertical dinámico (56°-60°, tope 62°)
      this.camera.fov = Math.min(62, Math.max(54, 56 + (0.56 - aspect) * 14));
    } else {
      // 16:9 y 19.5:9: FOV vertical fijo 46° (escala aparente constante)
      this.camera.fov = 46;
    }

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(safeW, safeH, false);
  }

  getIsPortrait(): boolean {
    return this.isPortrait;
  }

  setPortraitPan(x: number): void {
    this.targetPanX = THREE.MathUtils.clamp(x, -0.96, 1.24);
  }

  snapCameraImmediate(): void {
    this.panX = this.targetPanX;
    this.computeDesiredCamera();
    this.currentPos.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.camera.position.copy(this.currentPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.currentLook);
  }

  nudgePortraitPan(deltaX: number): void {
    this.setPortraitPan(this.targetPanX + deltaX);
  }

  getPortraitPan(): number {
    return this.targetPanX;
  }

  setZone(zone: CameraZone, customTarget?: CameraTarget | null): void {
    this.focusZone = zone;
    this.focusOverride = customTarget ?? null;

    if (zone === 'cold') this.setPortraitPan(-0.88);
    else if (zone === 'counter' || zone === 'default') this.setPortraitPan(-0.04);
    else if (zone === 'ovens') this.setPortraitPan(1.16);
    else if (zone === 'wash') this.setPortraitPan(-0.92);
    else if (zone === 'tray' || zone === 'cutting') this.setPortraitPan(-0.18);
    else if (zone === 'probe' || zone === 'audit') this.setPortraitPan(0.24);
  }

  getZone(): CameraZone {
    return this.focusZone;
  }

  private computeDesiredCamera(): void {
    if (this.focusOverride) {
      this.desiredPos.copy(this.focusOverride.pos);
      this.desiredLook.copy(this.focusOverride.look);
      return;
    }

    if (this.isPortrait) {
      // Base portrait: (panX, 1.50, 1.43) -> lookAt (panX, 0.96, 0.00)
      switch (this.focusZone) {
        case 'cold':
          this.desiredPos.set(this.panX, 1.48, 1.56);
          this.desiredLook.set(this.panX, 0.90, 0.0);
          break;
        case 'wash':
          this.desiredPos.set(-0.92, 1.46, 0.92);
          this.desiredLook.set(-0.98, 0.96, -0.05);
          break;
        case 'cutting':
          this.desiredPos.set(-0.36, 1.38, 0.84);
          this.desiredLook.set(-0.38, 0.92, 0.08);
          break;
        case 'probe':
          this.desiredPos.set(0.28, 1.36, 0.82);
          this.desiredLook.set(0.28, 0.94, 0.05);
          break;
        case 'audit':
          this.desiredPos.set(-0.12, 1.40, 0.96);
          this.desiredLook.set(-0.12, 0.94, 0.06);
          break;
        default:
          this.desiredPos.set(this.panX, 1.50, 1.43);
          this.desiredLook.set(this.panX, 0.96, 0.0);
          break;
      }
    } else {
      // Maestro 16:9 / 19.5:9 fiel a concepto-1.png
      switch (this.focusZone) {
        case 'wash':
          this.desiredPos.set(-0.82, 1.42, 0.90);
          this.desiredLook.set(-0.96, 0.96, -0.06);
          break;
        case 'cold':
          this.desiredPos.set(-0.56, 1.38, 1.05);
          this.desiredLook.set(-0.74, 0.82, -0.04);
          break;
        case 'cutting':
          this.desiredPos.set(-0.32, 1.34, 0.82);
          this.desiredLook.set(-0.38, 0.92, 0.08);
          break;
        case 'probe':
          this.desiredPos.set(0.26, 1.34, 0.80);
          this.desiredLook.set(0.28, 0.94, 0.05);
          break;
        case 'ovens':
          this.desiredPos.set(0.88, 1.44, 1.18);
          this.desiredLook.set(1.12, 1.02, -0.02);
          break;
        case 'audit':
          this.desiredPos.set(-0.08, 1.38, 0.92);
          this.desiredLook.set(-0.08, 0.94, 0.06);
          break;
        default:
          this.desiredPos.set(0.0, 1.48, 1.18);
          this.desiredLook.set(0.0, 0.96, 0.0);
          break;
      }
    }
  }

  updateAndRender(dt: number): RenderMetrics {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    const panLambda = 9.0;
    const camLambda = 7.0;

    this.panX = THREE.MathUtils.damp(this.panX, this.targetPanX, panLambda, safeDt);
    this.computeDesiredCamera();

    this.currentPos.x = THREE.MathUtils.damp(this.currentPos.x, this.desiredPos.x, camLambda, safeDt);
    this.currentPos.y = THREE.MathUtils.damp(this.currentPos.y, this.desiredPos.y, camLambda, safeDt);
    this.currentPos.z = THREE.MathUtils.damp(this.currentPos.z, this.desiredPos.z, camLambda, safeDt);

    this.currentLook.x = THREE.MathUtils.damp(this.currentLook.x, this.desiredLook.x, camLambda, safeDt);
    this.currentLook.y = THREE.MathUtils.damp(this.currentLook.y, this.desiredLook.y, camLambda, safeDt);
    this.currentLook.z = THREE.MathUtils.damp(this.currentLook.z, this.desiredLook.z, camLambda, safeDt);

    this.camera.position.copy(this.currentPos);
    this.camera.up.set(0, 1, 0); // roll = 0° estricto
    this.camera.lookAt(this.currentLook);

    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.lastFrameMs = Math.max(0.1, performance.now() - t0);

    this.frameCount++;
    this.fpsAccum += safeDt;
    if (this.fpsAccum >= 0.5) {
      this.lastFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    const info = this.renderer.info;
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      fps: this.lastFps,
      frameTimeMs: Number(this.lastFrameMs.toFixed(2)),
      width: this.renderer.domElement.clientWidth,
      height: this.renderer.domElement.clientHeight,
      isPortrait: this.isPortrait,
      panX: Number(this.panX.toFixed(2)),
    };
  }
}
