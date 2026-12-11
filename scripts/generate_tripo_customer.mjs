import fs from 'node:fs';
import path from 'node:path';

const TOKEN_FILE = '/home/emonfort/.openmausbot/workspaces/aca09526-bf8d-402c-89b0-cfd959ca665c/.openmausbot-secrets/34d32134-e4aa-4b1d-88c8-09d7c6295665/vault-48da7580-f99e-41ca-bd04-7e9da6eef65c';
const OUT_DIR = '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/tripo';
fs.mkdirSync(OUT_DIR, { recursive: true });

const API = 'https://api.tripo3d.ai/v2/openapi';
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
const MAX_BUDGET = 120;

async function apiReq(endpoint, method = 'GET', body = null) {
  const res = await fetch(`${API}${endpoint}`, {
    method,
    headers: {
      'Authorization': `Bearer ${TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  if (!res.ok || json.code !== 0) {
    throw new Error(`Tripo ${endpoint} failed: ${JSON.stringify(json)}`);
  }
  return json.data;
}

async function waitTask(taskId, label) {
  for (let i = 0; i < 90; i++) {
    const data = await apiReq(`/task/${taskId}`);
    if (data.status === 'success') {
      console.log(`[Tripo] ${label} (${taskId}) succeeded.`);
      return data;
    }
    if (data.status === 'failed' || data.status === 'cancelled' || data.status === 'banned' || data.status === 'expired') {
      throw new Error(`[Tripo] ${label} ended with status=${data.status}`);
    }
    if (i % 4 === 0) {
      console.log(`[Tripo] ${label}: ${data.status} (${data.progress ?? 0}%)`);
    }
    await new Promise(r => setTimeout(r, 3000));
  }
  throw new Error(`[Tripo] ${label} timed out`);
}

async function downloadFile(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`[Tripo] Saved ${path.basename(dest)} (${Math.round(buf.length / 1024)} KB)`);
}

async function main() {
  const balStart = (await apiReq('/user/balance')).balance;
  console.log(`[Tripo] Initial balance: ${balStart}`);

  // Step 1: text_to_model (stylized warm Pixar cafe customer in clean A-pose for rigging)
  const gen = await apiReq('/task', 'POST', {
    type: 'text_to_model',
    model_version: 'v2.5-20250123',
    prompt: 'Friendly young European coffee shop customer, stylized warm Pixar 3D character, wearing a cozy cream knitted sweater and sage green scarf, warm smile, standing upright in clean A-pose, full body, clean smooth low-poly game character geometry, matte soft PBR textures, no props, no base',
    face_limit: 6500,
    texture: true,
    pbr: true,
    texture_quality: 'standard',
  });
  const genRes = await waitTask(gen.task_id, 'text_to_model');
  const balAfterGen = (await apiReq('/user/balance')).balance;
  const spentGen = balStart - balAfterGen;
  console.log(`[Tripo] Spent on generation: ${spentGen} credits (balance: ${balAfterGen})`);

  const rawUrl = genRes.output?.pbr_model || genRes.output?.model;
  if (rawUrl) {
    await downloadFile(rawUrl, path.join(OUT_DIR, 'customer_static.glb'));
  }

  let finalModelUrl = rawUrl;
  let finalSpent = spentGen;

  // Step 2: Check prerig + rig + idle retarget if safely within 120 credit budget
  if (spentGen + 45 <= MAX_BUDGET) {
    try {
      const rig = await apiReq('/task', 'POST', {
        type: 'animate_rig',
        original_model_task_id: gen.task_id,
        out_format: 'glb',
      });
      const rigRes = await waitTask(rig.task_id, 'animate_rig');
      const balAfterRig = (await apiReq('/user/balance')).balance;
      finalSpent = balStart - balAfterRig;
      console.log(`[Tripo] Spent after rig: ${finalSpent} credits (balance: ${balAfterRig})`);

      if (rigRes.output?.model) {
        finalModelUrl = rigRes.output.model;
        await downloadFile(finalModelUrl, path.join(OUT_DIR, 'customer_rigged.glb'));
      }

      if (finalSpent + 20 <= MAX_BUDGET) {
        const anim = await apiReq('/task', 'POST', {
          type: 'animate_retarget',
          original_model_task_id: rig.task_id,
          out_format: 'glb',
          animation: 'preset:idle',
        });
        const animRes = await waitTask(anim.task_id, 'animate_retarget(idle)');
        const balAfterAnim = (await apiReq('/user/balance')).balance;
        finalSpent = balStart - balAfterAnim;
        console.log(`[Tripo] Total spent after idle animation: ${finalSpent} credits (balance: ${balAfterAnim})`);
        if (animRes.output?.model) {
          finalModelUrl = animRes.output.model;
          await downloadFile(finalModelUrl, path.join(OUT_DIR, 'customer_animated.glb'));
        }
      }
    } catch (err) {
      console.warn('[Tripo] Rig/retarget step warning (falling back to static model):', err.message);
    }
  }

  const meta = {
    task_id: gen.task_id,
    credits_start: balStart,
    credits_spent: finalSpent,
    budget_limit: MAX_BUDGET,
    files: fs.readdirSync(OUT_DIR),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'tripo_meta.json'), JSON.stringify(meta, null, 2));
  console.log('[Tripo] Summary:', JSON.stringify(meta));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
