import * as THREE from 'three';

type ParticleKind = 'steam' | 'spray' | 'sparkle' | 'bubble' | 'glow';

interface ParticleSlot {
  sprite: THREE.Sprite;
  active: boolean;
  kind: ParticleKind;
  age: number;
  life: number;
  vel: THREE.Vector3;
  baseScale: number;
  endScale: number;
  maxOpacity: number;
}

function makeSoftCircleTexture(innerColor: string, midColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.45, midColor);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSteamWispTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 4; i++) {
    const cx = 64 + (i - 1.5) * 10;
    const cy = 64 + Math.sin(i * 1.9) * 14;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 38);
    grad.addColorStop(0, 'rgba(255, 250, 240, 0.42)');
    grad.addColorStop(0.55, 'rgba(255, 245, 230, 0.16)');
    grad.addColorStop(1, 'rgba(255, 245, 230, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pool ligero de partículas 3D con un tope estricto de <= 24 quads activos
 * (cero EffectComposer / Bloom, cumplimiento estricto de 60 FPS móvil).
 */
export class ParticleFX {
  readonly group = new THREE.Group();
  private readonly slots: ParticleSlot[] = [];
  private readonly textures: Record<ParticleKind, THREE.CanvasTexture>;
  private steamTimer = 0;

  constructor(maxParticles = 24) {
    this.group.name = 'ParticleFX';
    this.textures = {
      steam: makeSteamWispTexture(),
      spray: makeSoftCircleTexture('rgba(225,245,255,0.95)', 'rgba(180,225,250,0.45)'),
      sparkle: makeSoftCircleTexture('rgba(255,235,165,1.0)', 'rgba(245,180,70,0.5)'),
      bubble: makeSoftCircleTexture('rgba(220,255,245,0.9)', 'rgba(130,220,200,0.4)'),
      glow: makeSoftCircleTexture('rgba(255,140,55,0.95)', 'rgba(255,95,35,0.4)'),
    };

    for (let i = 0; i < maxParticles; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.steam,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.slots.push({
        sprite,
        active: false,
        kind: 'steam',
        age: 0,
        life: 1,
        vel: new THREE.Vector3(),
        baseScale: 0.05,
        endScale: 0.14,
        maxOpacity: 0.5,
      });
    }
  }

  private acquire(): ParticleSlot | null {
    for (const s of this.slots) {
      if (!s.active) return s;
    }
    // Recicla el más antiguo para no exceder jamás los 24 quads
    let oldest = this.slots[0];
    for (const s of this.slots) {
      if (s.age / s.life > oldest.age / oldest.life) oldest = s;
    }
    return oldest;
  }

  private spawn(
    kind: ParticleKind,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    life: number,
    baseScale: number,
    endScale: number,
    maxOpacity: number,
    additive = true
  ): void {
    const slot = this.acquire();
    if (!slot) return;
    slot.active = true;
    slot.kind = kind;
    slot.age = 0;
    slot.life = life;
    slot.vel.copy(vel);
    slot.baseScale = baseScale;
    slot.endScale = endScale;
    slot.maxOpacity = maxOpacity;

    const mat = slot.sprite.material as THREE.SpriteMaterial;
    mat.map = this.textures[kind];
    mat.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    mat.opacity = 0;
    slot.sprite.position.copy(pos);
    slot.sprite.scale.setScalar(baseScale);
    slot.sprite.visible = true;
  }

  emitSteamAt(worldPos: THREE.Vector3, dt: number): void {
    this.steamTimer += dt;
    if (this.steamTimer < 0.34) return;
    this.steamTimer = 0;
    const p = worldPos.clone();
    p.x += (Math.random() - 0.5) * 0.05;
    p.z += (Math.random() - 0.5) * 0.03;
    p.y += 0.035;
    this.spawn(
      'steam',
      p,
      new THREE.Vector3((Math.random() - 0.5) * 0.015, 0.075 + Math.random() * 0.02, (Math.random() - 0.5) * 0.012),
      1.65,
      0.06,
      0.19,
      0.42,
      false
    );
  }

  burstSpray(targetPos: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const p = targetPos.clone();
      p.y += 0.07 + Math.random() * 0.03;
      p.x += (Math.random() - 0.5) * 0.03;
      p.z += (Math.random() - 0.5) * 0.03;
      const v = new THREE.Vector3(
        (Math.random() - 0.5) * 0.16,
        -0.06 - Math.random() * 0.05,
        (Math.random() - 0.5) * 0.14
      );
      this.spawn('spray', p, v, 0.48 + Math.random() * 0.18, 0.018, 0.045, 0.72, true);
    }
  }

  burstSparkles(pos: THREE.Vector3, count = 6): void {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const p = pos.clone();
      p.y += 0.05;
      const v = new THREE.Vector3(Math.cos(ang) * 0.08, 0.12 + Math.random() * 0.06, Math.sin(ang) * 0.08);
      this.spawn('sparkle', p, v, 0.75, 0.03, 0.01, 0.9, true);
    }
  }

  emitSoapBubbles(sinkPos: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) {
      const p = sinkPos.clone();
      p.x += (Math.random() - 0.5) * 0.08;
      p.z += (Math.random() - 0.5) * 0.06;
      p.y += 0.03;
      this.spawn('bubble', p, new THREE.Vector3(0, 0.08 + Math.random() * 0.04, 0), 0.7, 0.018, 0.034, 0.65, true);
    }
  }

  emitToasterGlow(toasterPos: THREE.Vector3): void {
    const p = toasterPos.clone();
    p.y += 0.18;
    p.z += 0.05;
    this.spawn('glow', p, new THREE.Vector3(0, 0.01, 0.01), 0.35, 0.12, 0.18, 0.55, true);
  }

  update(dt: number): void {
    for (const s of this.slots) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.sprite.visible = false;
        continue;
      }
      const t = s.age / s.life;
      s.sprite.position.addScaledVector(s.vel, dt);
      if (s.kind === 'steam') {
        s.sprite.position.x += Math.sin(s.age * 3.5) * 0.008 * dt;
      }
      const scale = THREE.MathUtils.lerp(s.baseScale, s.endScale, t);
      s.sprite.scale.setScalar(scale);
      const fadeIn = Math.min(1, t * 4);
      const fadeOut = 1 - Math.max(0, (t - 0.45) / 0.55);
      (s.sprite.material as THREE.SpriteMaterial).opacity = s.maxOpacity * fadeIn * fadeOut;
    }
  }
}
