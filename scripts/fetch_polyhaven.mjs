#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  center,
  dedup,
  meshopt,
  prune,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_ROOT = path.resolve(__dirname, '..');
const PUBLIC_ASSETS = path.join(GAME_ROOT, 'public', 'assets');
const WORK_DIR = path.join(os.tmpdir(), 'polyhaven_fetch_cache');

const HDRI_SPEC = {
  id: 'photo_studio_loft_hall',
  outFile: path.join(PUBLIC_ASSETS, 'hdri', 'morning_cafe_1k.hdr'),
  resolution: '1k',
};

const TEXTURE_SPECS = [
  {
    name: 'oak',
    id: 'oak_veneer_01',
    size: 1024,
    isMetal: false,
    defaultMetalValue: 0,
  },
  {
    name: 'quartz',
    id: 'marble_01',
    size: 1024,
    isMetal: false,
    defaultMetalValue: 0,
  },
  {
    name: 'tile',
    id: 'long_white_tiles',
    size: 512,
    isMetal: false,
    defaultMetalValue: 0,
  },
  {
    name: 'steel',
    id: 'metal_plate_02',
    size: 512,
    isMetal: true,
    defaultMetalValue: 230,
    brightenStainless: true,
  },
];

const MODEL_SPECS = [
  {
    outName: 'plate.glb',
    id: 'tea_set_01',
    keepNodes: ['tea_set_01_plate_large_circular_03'],
    maxTris: 5000,
    maxBytes: 800 * 1024,
  },
  {
    outName: 'espresso_cup.glb',
    id: 'tea_set_01',
    keepNodes: ['tea_set_01_cup_small_01'],
    maxTris: 5000,
    maxBytes: 800 * 1024,
  },
  {
    outName: 'potted_plant.glb',
    id: 'potted_plant_04',
    keepNodes: ['potted_plant_04_pot', 'potted_plant_04_dirt', 'potted_plant_04_plant'],
    targetTris: 4200,
    maxTris: 5000,
    maxBytes: 800 * 1024,
  },
  {
    outName: 'glass_jar.glb',
    id: 'chemistry_set',
    keepNodes: ['chemistry_set_bottle_clear_b', 'chemistry_set_bottle_clear_b_cork'],
    applyGlassAlpha: true,
    maxTris: 5000,
    maxBytes: 800 * 1024,
  },
];

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function countTriangles(doc) {
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      if (idx) {
        tris += idx.getCount() / 3;
      } else {
        const pos = prim.getAttribute('POSITION');
        if (pos) tris += pos.getCount() / 3;
      }
    }
  }
  return Math.round(tris);
}

function getBounds(doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const t = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        const v = pos.getElement(i, []);
        const x = t[0] * v[0] + t[4] * v[1] + t[8] * v[2] + t[12];
        const y = t[1] * v[0] + t[5] * v[1] + t[9] * v[2] + t[13];
        const z = t[2] * v[0] + t[6] * v[1] + t[10] * v[2] + t[14];
        min[0] = Math.min(min[0], x);
        min[1] = Math.min(min[1], y);
        min[2] = Math.min(min[2], z);
        max[0] = Math.max(max[0], x);
        max[1] = Math.max(max[1], y);
        max[2] = Math.max(max[2], z);
      }
    }
  }
  return {
    min: min.map((n) => Number(n.toFixed(4))),
    max: max.map((n) => Number(n.toFixed(4))),
    size: [0, 1, 2].map((i) => Number((max[i] - min[i]).toFixed(4))),
  };
}

function pickTexUrl(filesObj, keys) {
  for (const key of keys) {
    const entry = filesObj[key]?.['1k'];
    if (!entry) continue;
    if (entry.jpg?.url) return entry.jpg.url;
    if (entry.png?.url) return entry.png.url;
  }
  return null;
}

async function processHdri(infoCache) {
  console.log(`Downloading HDRI: ${HDRI_SPEC.id} (${HDRI_SPEC.resolution})...`);
  const [info, files] = await Promise.all([
    fetchJson(`https://api.polyhaven.com/info/${HDRI_SPEC.id}`),
    fetchJson(`https://api.polyhaven.com/files/${HDRI_SPEC.id}`),
  ]);
  infoCache.set(HDRI_SPEC.id, info);

  const hdrEntry = files.hdri?.[HDRI_SPEC.resolution]?.hdr;
  if (!hdrEntry?.url) {
    throw new Error(`No ${HDRI_SPEC.resolution} .hdr found for ${HDRI_SPEC.id}`);
  }
  const buf = await fetchBuffer(hdrEntry.url);
  ensureDir(path.dirname(HDRI_SPEC.outFile));
  fs.writeFileSync(HDRI_SPEC.outFile, buf);

  return {
    type: 'HDRI',
    id: HDRI_SPEC.id,
    name: info.name,
    authors: Object.keys(info.authors || {}).join(', '),
    relPath: path.relative(GAME_ROOT, HDRI_SPEC.outFile),
    resolution: '1024x512 (1k equirectangular HDR)',
    tris: '-',
    sizeKB: +(buf.byteLength / 1024).toFixed(1),
  };
}

async function extractChannelGray(buf, size) {
  return sharp(buf)
    .resize(size, size, { fit: 'fill' })
    .grayscale()
    .raw()
    .toBuffer();
}

async function processTextures(infoCache) {
  const records = [];

  for (const spec of TEXTURE_SPECS) {
    console.log(`Processing texture set "${spec.name}" (${spec.id}, ${spec.size}px)...`);
    const [info, files] = await Promise.all([
      fetchJson(`https://api.polyhaven.com/info/${spec.id}`),
      fetchJson(`https://api.polyhaven.com/files/${spec.id}`),
    ]);
    infoCache.set(spec.id, info);

    const diffUrl = pickTexUrl(files, ['Diffuse', 'albedo', 'col']);
    const norUrl = pickTexUrl(files, ['nor_gl']);
    const aoUrl = pickTexUrl(files, ['AO']);
    const roughUrl = pickTexUrl(files, ['Rough']);
    const metalUrl = pickTexUrl(files, ['Metal']);
    const armUrl = pickTexUrl(files, ['arm']);

    if (!diffUrl || !norUrl) {
      throw new Error(`Missing Diffuse or nor_gl for ${spec.id}`);
    }

    const outDir = path.join(PUBLIC_ASSETS, 'textures', spec.name);
    ensureDir(outDir);

    // 1. Diffuse
    const diffBuf = await fetchBuffer(diffUrl);
    let diffPipeline = sharp(diffBuf).resize(spec.size, spec.size, { fit: 'fill' });
    if (spec.brightenStainless) {
      // Gently lift and neutralize steel plate albedo to clean brushed stainless steel
      diffPipeline = diffPipeline
        .modulate({ saturation: 0.15, brightness: 1.85 })
        .linear(1.0, 28);
    }
    const diffOut = path.join(outDir, 'diffuse.jpg');
    await diffPipeline.jpeg({ quality: 86, mozjpeg: true }).toFile(diffOut);

    // 2. Normal (OpenGL)
    const norBuf = await fetchBuffer(norUrl);
    const norOut = path.join(outDir, 'normal.jpg');
    await sharp(norBuf)
      .resize(spec.size, spec.size, { fit: 'fill' })
      .jpeg({ quality: 88, mozjpeg: true })
      .toFile(norOut);

    // 3. ORM (R=AO, G=Roughness, B=Metalness)
    let aoGray;
    let roughGray;
    let metalGray;

    if (aoUrl && roughUrl) {
      const [aoBuf, roughBuf] = await Promise.all([fetchBuffer(aoUrl), fetchBuffer(roughUrl)]);
      aoGray = await extractChannelGray(aoBuf, spec.size);
      roughGray = await extractChannelGray(roughBuf, spec.size);
    } else if (armUrl) {
      const armRaw = await sharp(await fetchBuffer(armUrl))
        .resize(spec.size, spec.size, { fit: 'fill' })
        .removeAlpha()
        .raw()
        .toBuffer();
      aoGray = Buffer.alloc(spec.size * spec.size);
      roughGray = Buffer.alloc(spec.size * spec.size);
      for (let i = 0; i < spec.size * spec.size; i++) {
        aoGray[i] = armRaw[i * 3];
        roughGray[i] = armRaw[i * 3 + 1];
      }
    } else {
      aoGray = Buffer.alloc(spec.size * spec.size, 255);
      roughGray = Buffer.alloc(spec.size * spec.size, 140);
    }

    if (metalUrl) {
      const metalBuf = await fetchBuffer(metalUrl);
      metalGray = await extractChannelGray(metalBuf, spec.size);
      if (spec.isMetal) {
        for (let i = 0; i < metalGray.length; i++) {
          metalGray[i] = Math.max(metalGray[i], spec.defaultMetalValue);
        }
      }
    } else {
      metalGray = Buffer.alloc(spec.size * spec.size, spec.defaultMetalValue);
    }

    const ormRaw = Buffer.alloc(spec.size * spec.size * 3);
    for (let i = 0; i < spec.size * spec.size; i++) {
      ormRaw[i * 3] = aoGray[i];
      ormRaw[i * 3 + 1] = roughGray[i];
      ormRaw[i * 3 + 2] = metalGray[i];
    }

    const ormOut = path.join(outDir, 'orm.jpg');
    await sharp(ormRaw, { raw: { width: spec.size, height: spec.size, channels: 3 } })
      .jpeg({ quality: 85, mozjpeg: true })
      .toFile(ormOut);

    for (const [label, filePath] of [
      ['diffuse.jpg', diffOut],
      ['normal.jpg', norOut],
      ['orm.jpg', ormOut],
    ]) {
      const st = fs.statSync(filePath);
      records.push({
        type: `Texture (${spec.name}/${label})`,
        id: spec.id,
        name: info.name,
        authors: Object.keys(info.authors || {}).join(', '),
        relPath: path.relative(GAME_ROOT, filePath),
        resolution: `${spec.size}x${spec.size}`,
        tris: '-',
        sizeKB: +(st.size / 1024).toFixed(1),
      });
    }
  }

  return records;
}

async function downloadGltfPackage(id, filesObj) {
  const gltfEntry = filesObj.gltf?.['1k']?.gltf;
  if (!gltfEntry?.url) throw new Error(`No 1k gltf found for model ${id}`);

  const modelWorkDir = path.join(WORK_DIR, id);
  ensureDir(modelWorkDir);

  const gltfPath = path.join(modelWorkDir, `${id}_1k.gltf`);
  if (!fs.existsSync(gltfPath)) {
    fs.writeFileSync(gltfPath, await fetchBuffer(gltfEntry.url));
  }

  for (const [relPath, entry] of Object.entries(gltfEntry.include || {})) {
    const dest = path.join(modelWorkDir, relPath);
    if (!fs.existsSync(dest)) {
      ensureDir(path.dirname(dest));
      fs.writeFileSync(dest, await fetchBuffer(entry.url));
    }
  }

  return gltfPath;
}

async function processModels(infoCache) {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
  const outDir = path.join(PUBLIC_ASSETS, 'models', 'polyhaven');
  ensureDir(outDir);

  const records = [];

  for (const spec of MODEL_SPECS) {
    console.log(`Processing model "${spec.outName}" from ${spec.id}...`);
    const [info, files] = await Promise.all([
      infoCache.has(spec.id)
        ? infoCache.get(spec.id)
        : fetchJson(`https://api.polyhaven.com/info/${spec.id}`),
      fetchJson(`https://api.polyhaven.com/files/${spec.id}`),
    ]);
    infoCache.set(spec.id, info);

    const gltfPath = await downloadGltfPackage(spec.id, files);
    const doc = await io.read(gltfPath);

    // Keep only requested nodes in the scene
    const keepSet = new Set(spec.keepNodes);
    const scene = doc.getRoot().listScenes()[0];
    const keptNodes = [];
    for (const node of doc.getRoot().listNodes()) {
      if (keepSet.has(node.getName())) {
        keptNodes.push(node);
      }
    }
    if (keptNodes.length === 0) {
      throw new Error(`No matching nodes found for ${spec.outName} in ${spec.id}`);
    }

    for (const child of scene.listChildren()) {
      scene.removeChild(child);
    }
    for (const node of keptNodes) {
      scene.addChild(node);
    }

    await doc.transform(prune(), dedup());

    // Optional clear glass translucency fix for chemistry_set_glass
    if (spec.applyGlassAlpha) {
      for (const mat of doc.getRoot().listMaterials()) {
        if (mat.getName() === 'chemistry_set_glass') {
          mat.setAlphaMode('BLEND');
          mat.setBaseColorTexture(null);
          mat.setBaseColorFactor([0.88, 0.94, 0.96, 0.34]);
          mat.setRoughnessFactor(0.12);
          mat.setMetallicFactor(0.02);
        }
      }
      await doc.transform(prune());
    }

    // Center on XZ=0 with minY=0
    await doc.transform(center({ pivot: 'below' }));

    // Simplify if above target/max tris
    let tris = countTriangles(doc);
    if (spec.targetTris && tris > spec.targetTris) {
      const ratio = spec.targetTris / tris;
      await doc.transform(
        weld({ tolerance: 0.0005 }),
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error: 0.01,
        }),
      );
      tris = countTriangles(doc);
    }

    if (tris > spec.maxTris) {
      const ratio = (spec.maxTris * 0.88) / tris;
      await doc.transform(
        weld({ tolerance: 0.0005 }),
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error: 0.02,
        }),
      );
      tris = countTriangles(doc);
    }

    // Resize embedded textures to <=512px and compress to JPEG (preserving alpha PNGs if any)
    await doc.transform(
      textureCompress({
        encoder: sharp,
        resize: [512, 512],
        targetFormat: 'jpeg',
        quality: 82,
      }),
      dedup(),
      prune(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    );

    const outPath = path.join(outDir, spec.outName);
    const glbBytes = await io.writeBinary(doc);
    fs.writeFileSync(outPath, glbBytes);

    // Verify by reading back
    const verifyDoc = await io.readBinary(glbBytes);
    const finalTris = countTriangles(verifyDoc);
    const bounds = getBounds(verifyDoc);
    const texSizes = verifyDoc
      .getRoot()
      .listTextures()
      .map((t) => {
        const s = t.getSize();
        return s ? `${s[0]}x${s[1]}` : 'unknown';
      });

    if (finalTris > spec.maxTris) {
      throw new Error(`${spec.outName} exceeded max tris: ${finalTris} > ${spec.maxTris}`);
    }
    if (glbBytes.byteLength > spec.maxBytes) {
      throw new Error(`${spec.outName} exceeded max bytes: ${glbBytes.byteLength} > ${spec.maxBytes}`);
    }

    console.log(
      `  -> ${spec.outName}: ${finalTris} tris, ${(glbBytes.byteLength / 1024).toFixed(1)} KB, size=${JSON.stringify(bounds.size)}, textures=[${texSizes.join(', ')}]`,
    );

    records.push({
      type: `Model (${spec.outName})`,
      id: spec.id,
      name: info.name,
      authors: Object.keys(info.authors || {}).join(', '),
      relPath: path.relative(GAME_ROOT, outPath),
      resolution: texSizes.length ? `textures ${texSizes[0]}` : 'no textures',
      tris: String(finalTris),
      sizeKB: +(glbBytes.byteLength / 1024).toFixed(1),
      notes: `Nodes: ${spec.keepNodes.join(' + ')}; bounds(m): ${bounds.size.join('×')}`,
    });
  }

  return records;
}

function writeLicensesMarkdown(records) {
  const lines = [
    '# Poly Haven Assets & Licenses',
    '',
    'Todos los recursos en `public/assets/` proceden de la API oficial de [Poly Haven](https://polyhaven.com/) y se distribuyen bajo licencia **CC0 1.0 Universal (Public Domain Dedication)**.',
    '',
    '- Licencia oficial Poly Haven: <https://polyhaven.com/license> (`CC0 1.0 Universal`)',
    '- Script reproducible: [`scripts/fetch_polyhaven.mjs`](../../scripts/fetch_polyhaven.mjs)',
    '',
    '| Archivo | Tipo | ID Polyhaven | Autor(es) | URL | Licencia | Resolución final | Triángulos | Peso (KB) |',
    '| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |',
  ];

  for (const r of records) {
    const url = `https://polyhaven.com/a/${r.id}`;
    lines.push(
      `| \`${r.relPath}\` | ${r.type} | \`${r.id}\` | ${r.authors || 'Poly Haven'} | ${url} | CC0 1.0 Universal | ${r.resolution} | ${r.tris} | ${r.sizeKB} |`,
    );
  }

  lines.push('');
  lines.push('## Notas de optimización');
  lines.push('- Texturas `oak` y `quartz` redimensionadas a `1024×1024`; `tile` y `steel` a `512×512`.');
  lines.push('- Canales `orm.jpg` empaquetados explícitamente como `R=AO`, `G=Roughness`, `B=Metalness` (`0` para no-metales, `>=230` para acero).');
  lines.push('- Modelos `.glb` centrados en `(0, 0)` con base en `Y = 0`, texturas embebidas redimensionadas a máx. `512×512` (JPEG q=82), geometría optimizada con `prune`, `dedup`, simplificación cuando aplica (<5,000 tris) y compresión `EXT_meshopt_compression` (`meshoptimizer`).');

  const outPath = path.join(PUBLIC_ASSETS, 'LICENSES.md');
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Wrote ${outPath}`);
}

async function main() {
  const infoCache = new Map();
  try {
    const hdriRec = await processHdri(infoCache);
    const texRecs = await processTextures(infoCache);
    const modelRecs = await processModels(infoCache);
    writeLicensesMarkdown([hdriRec, ...texRecs, ...modelRecs]);
    console.log('All Polyhaven Priority-1 assets fetched and optimized successfully.');
  } finally {
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
