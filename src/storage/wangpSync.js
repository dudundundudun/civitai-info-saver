import { extractRecommendedWeight, sanitizeFilenamePreservingExt, sanitizeSegment } from "../shared/sanitize.js";

const IDB_NAME = "CivitaiInfoSaverExtFS";
const IDB_STORE = "handles";
const WANGP_CONFIG_KEY = "wangpConfig";
const LORA_EXT_RE = /\.(safetensors|sft|pt|pth|ckpt)$/i;
const PARTIAL_LORA_RE = /^(.+\.(?:safetensors|sft|pt|pth|ckpt))\.(?:crdownload|part|tmp)$/i;

export const WANGP_DEFAULT_CATEGORIES = [
  { name: "Base & Unlock", parent: null, level: 0 },
  { name: "Motion & Physics", parent: null, level: 0 },
  { name: "Positions", parent: null, level: 0 },
  { name: "Cowgirl", parent: "Positions", level: 1 },
  { name: "Doggy & Prone", parent: "Positions", level: 1 },
  { name: "Missionary", parent: "Positions", level: 1 },
  { name: "Other Positions", parent: "Positions", level: 1 },
  { name: "Oral & Cumshots", parent: null, level: 0 },
  { name: "Foreplay & Solo", parent: null, level: 0 },
  { name: "Anatomy & Details", parent: null, level: 0 },
  { name: "Anime & Styles", parent: null, level: 0 },
  { name: "Dance & Misc", parent: null, level: 0 },
  { name: "Audio & Voice", parent: null, level: 0 },
  { name: "System / Accelerators", parent: null, level: 0 }
];

export function inferWangpModelKey(baseModel = "", override = "auto") {
  if (override && override !== "auto") return String(override).trim();
  const b = String(baseModel || "").toLowerCase();
  if (b.includes("minimax") || b.includes("h3")) return "minimax_h3";
  if (b.includes("krea")) return "krea2";
  if (b.includes("ltx-2") || b.includes("ltx2")) return "ltx2";
  if (b.includes("ltx")) return "ltxv";
  if (b.includes("wan") && b.includes("i2v")) return "wan_i2v";
  if (b.includes("wan")) return "wan";
  if (b.includes("flux 2") || b.includes("flux2")) return "flux2";
  if (b.includes("flux")) return "flux";
  if (b.includes("qwen")) return "qwen";
  if (b.includes("hunyuan")) return "hunyuan";
  if (b.includes("z-image") || b.includes("z_image")) return "z_image";
  return "minimax_h3";
}

export function dedupTriggerWords(raw) {
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = String(item || "").trim();
    if (!s) continue;
    const low = s.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(s);
    }
  }
  return out.join(", ");
}

export function stripHtmlToText(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildInfoTextFromPayload(payload = {}) {
  const parts = [];
  const vDesc = stripHtmlToText(payload.versionDescriptionText || payload.rawVersionDescriptionHtml || "");
  const mDesc = stripHtmlToText(payload.descriptionText || payload.rawDescriptionHtml || "");
  if (vDesc && !mDesc.includes(vDesc)) {
    parts.push(payload.versionName ? `[${payload.versionName}]\n${vDesc}` : vDesc);
  }
  if (mDesc) parts.push(mDesc);
  return parts.join("\n\n").trim();
}

export function extractStrengthForOrganizer(payload = {}) {
  const tips = String(payload.usageTips || "");
  if (tips) {
    const w = extractRecommendedWeight(tips);
    if (w && w !== "1") return w;
  }
  const desc = String(payload.descriptionText || "").slice(0, 1000);
  const m = desc.match(/(?:recommended\s+(?:weight|strength)|strength|weight)\s*(?:is|around|of|:|=)?\s*([0-9]+(?:\.[0-9]+)?)(?:\s*[-–to]+\s*([0-9]+(?:\.[0-9]+)?))?/i);
  if (m) {
    const v1 = Number(m[1]);
    const val = m[2] ? Math.round(((v1 + Number(m[2])) / 2) * 100) / 100 : v1;
    if (Number.isFinite(val) && val >= 0.1 && val <= 2.0) return String(val);
  }
  return "1";
}

export function classifyWangpGroups(relPath = "", title = "", infoText = "") {
  const relL = String(relPath || "").toLowerCase();
  const baseL = relL.split("/").pop() || "";
  const titleL = String(title || "").toLowerCase();
  // Match keywords against filename + title (not parent folder names like FINGERING+HANDJOB+pussy/)
  const ownText = `${baseL} ${titleL}`;
  const infoHead = String(infoText || "").slice(0, 350).toLowerCase();

  if (
    relL.startsWith("ptd_refasymopd/") ||
    ["pdd_8step_lora", "vdn_default_lora", "vdn_turbo_8step_lora", "p-h3-image_lora", "viggle_animate_distillation", "lightx2v", "hyperflow", "anyflow"].some((k) => baseL.includes(k))
  ) {
    return ["System / Accelerators"];
  }

  const groups = [];
  const add = (g) => {
    if (!groups.includes(g)) groups.push(g);
  };

  if (["jav-voice", "jav moans", "audio only", "voice"].some((k) => ownText.includes(k))) {
    add("Audio & Voice");
  }
  if (
    relL.startsWith("anime/") ||
    ["anime", "manga", "sakuga", "rezero", "2dan1m", "2d_", "2doral", "gurren", "flatanime", "vh5tape", "vhs", "screencap", "anirl"].some((k) => baseL.includes(k)) ||
    (["anime", "manga", "sakuga", "2d "].some((k) => titleL.includes(k)) && !baseL.includes("booster"))
  ) {
    add("Anime & Styles");
  }

  const posSubs = [];
  if (["cowgirl", "riding_pose", "bbcride"].some((k) => ownText.includes(k))) posSubs.push("Cowgirl");
  if (["doggy", "prone", "misdog"].some((k) => ownText.includes(k))) posSubs.push("Doggy & Prone");
  if (["mission", "misdog"].some((k) => ownText.includes(k))) posSubs.push("Missionary");
  if (["lotus", "standing sex", "penetrative sex"].some((k) => ownText.includes(k))) posSubs.push("Other Positions");
  if (posSubs.length > 0) {
    add("Positions");
    for (const s of posSubs) add(s);
  }

  if (
    ["blowjob", "bl0w_j0b", "fellatio", "deepthroat", "face fuck", "facefuck", "ultimatedt", "thr0at", "throat", "softsuck", "oral", "cumshot", "cimlg", "creampie", "cum_in_mouth", "cum_inside", "throbbing_cum", "f4c3spl4sh", "facial", "worship_it", "final thrust", "balls", "sucking", "licking", "testicles"].some((k) => ownText.includes(k))
  ) {
    add("Oral & Cumshots");
  }
  if (["fingering", "hand_job", "handjob", "hand job", "kiss", "tongue-roll", "tongue roll", "breastplay", "massage", "beanflk"].some((k) => ownText.includes(k))) {
    add("Foreplay & Solo");
  }
  if (
    ["detailed_penis", "mm3_dicks", "dick detailer", "penis", "dick", "hmpussy", "pussy", "vagina", "cameltoe", "titty", "boob", "johny_mamba", "flaccid", "plora"].some((k) => ownText.includes(k)) &&
    !groups.includes("Oral & Cumshots") &&
    !groups.includes("Foreplay & Solo")
  ) {
    add("Anatomy & Details");
  }
  if (
    relL.startsWith("motion/") ||
    ["motion", "movement", "speed", "mvmt", "grind", "slider", "acceleration", "jiggle", "ripple", "bounce", "vbvr", "physics"].some((k) => ownText.includes(k))
  ) {
    add("Motion & Physics");
  }
  if (["dance", "gyrate", "caramelldansen", "zero-two", "arms-down"].some((k) => baseL.includes(k))) {
    add("Dance & Misc");
  }

  // Classify as Base & Unlock only if not already matched to a specific action/anatomy/position
  const hasSpecificAction = groups.some((g) => g !== "Anime & Styles");
  if (
    !hasSpecificAction &&
    (["unlocked", "decensore", "allinone", "all-in-one", "aio", "mysticxxx", "dr34ml4y", "extreme-realism", "extreme realism", "naughtytimes", "eros_max", "eros max"].some((k) => ownText.includes(k)) ||
      (relL.startsWith("nsfw/") && !groups.includes("Anime & Styles")))
  ) {
    add("Base & Unlock");
  }

  if (groups.length === 0) {
    if (relL.startsWith("fellatio/")) add("Oral & Cumshots");
    else if (["blowjob", "deepthroat", "cumshot", "oral", "cums inside"].some((k) => infoHead.includes(k))) add("Oral & Cumshots");
    else if (["cowgirl", "doggy", "missionary"].some((k) => infoHead.includes(k))) {
      add("Positions");
      add("Other Positions");
    } else if (["motion", "speed", "jiggle", "physics"].some((k) => infoHead.includes(k))) add("Motion & Physics");
    else if (["anime", "2d", "manga"].some((k) => infoHead.includes(k))) add("Anime & Styles");
    else add("Dance & Misc");
  }

  return groups;
}

function expandGroupsWithParents(groupList, allGroups) {
  const byName = new Map(allGroups.map((g) => [g.name, g]));
  const result = [];
  const add = (n) => {
    if (n && !result.includes(n)) result.push(n);
  };
  for (const name of groupList) {
    const chain = [];
    let cur = byName.get(name);
    const seen = new Set();
    while (cur && !seen.has(cur.name)) {
      seen.add(cur.name);
      chain.unshift(cur.name);
      cur = cur.parent ? byName.get(cur.parent) : null;
    }
    if (chain.length > 0) {
      for (const c of chain) add(c);
    } else {
      add(name);
    }
  }
  return result;
}

export function isValidSyncPayload(payload) {
  if (!payload || typeof payload !== "object") return false;
  const rawFile = String(payload.fileName || payload.rawStorageFileName || "").split(/[\\/]/).pop().trim();
  const title = String(payload.title || "").trim();
  return Boolean(rawFile || title);
}

export function isDuplicateDownloadFilename(filename, existingBaseSet) {
  const base = String(filename || "").split("/").pop() || "";
  const m = base.match(/^(.+?)\s*\(\d+\)(\.[^.]+)$/);
  if (!m) return false;
  const canonical = `${m[1].trim()}${m[2]}`.toLowerCase();
  return existingBaseSet.has(canonical);
}

export function pruneOrganizerOrphansData(
  organizerData,
  diskRelSet,
  { protectedKeys = new Set(), protectedBasenames = new Set() } = {}
) {
  const data = organizerData && typeof organizerData === "object"
    ? {
        groups: Array.isArray(organizerData.groups) ? [...organizerData.groups] : [],
        loras: organizerData.loras && typeof organizerData.loras === "object" ? { ...organizerData.loras } : {},
        lora_order: organizerData.lora_order && typeof organizerData.lora_order === "object" ? { ...organizerData.lora_order } : {},
        last_group: organizerData.last_group || "All"
      }
    : { groups: [], loras: {}, lora_order: {}, last_group: "All" };

  const removedKeys = [];
  for (const key of Object.keys(data.loras)) {
    const baseLower = String(key || "").split("/").pop().toLowerCase();
    if (!diskRelSet.has(key) && !protectedKeys.has(key) && !protectedBasenames.has(baseLower)) {
      delete data.loras[key];
      removedKeys.push(key);
    }
  }
  return { data, removedKeys };
}

/**
 * Pure merge of a Civitai payload into a WanGP LoRA Organizer JSON object.
 */
export function mergePayloadIntoOrganizerData(
  organizerData,
  payload,
  { resolvedRelPath = "", selectedGroup = "", previewFilename = "" } = {}
) {
  const data = organizerData && typeof organizerData === "object"
    ? {
        groups: Array.isArray(organizerData.groups) ? [...organizerData.groups] : [],
        loras: organizerData.loras && typeof organizerData.loras === "object" ? { ...organizerData.loras } : {},
        lora_order: organizerData.lora_order && typeof organizerData.lora_order === "object" ? { ...organizerData.lora_order } : {},
        last_group: organizerData.last_group || "All"
      }
    : { groups: [], loras: {}, lora_order: {}, last_group: "All" };

  // Ensure default category tree exists
  const existingGroupNames = new Set(data.groups.map((g) => g?.name).filter(Boolean));
  for (const g of WANGP_DEFAULT_CATEGORIES) {
    if (!existingGroupNames.has(g.name)) {
      data.groups.push({ ...g });
      existingGroupNames.add(g.name);
    }
  }
  if (selectedGroup && selectedGroup !== "auto" && !existingGroupNames.has(selectedGroup)) {
    data.groups.push({ name: selectedGroup, parent: null, level: 0 });
    existingGroupNames.add(selectedGroup);
  }

  const rawFile = String(payload.fileName || payload.rawStorageFileName || "").split(/[\\/]/).pop() || "";
  const fallbackFile = rawFile || `${sanitizeSegment(payload.title || "LoRA", 70)}.safetensors`;
  const baseLower = fallbackFile.toLowerCase();

  // Pick the exact relative key: 1) disk scan match, 2) existing key matching basename, 3) fallback bare filename
  let targetKey = resolvedRelPath || "";
  if (!targetKey) {
    const existingKeys = Object.keys(data.loras);
    const matchedSubfolderKey = existingKeys.find(
      (k) => k.includes("/") && k.split("/").pop().toLowerCase() === baseLower
    );
    const matchedExactKey = existingKeys.find((k) => k.toLowerCase() === baseLower);
    targetKey = matchedSubfolderKey || matchedExactKey || fallbackFile;
  }

  let prev = data.loras[targetKey] && typeof data.loras[targetKey] === "object" ? data.loras[targetKey] : {};
  // If LoRA was later moved into a subfolder on disk, migrate any old bare-filename entry cleanly
  if (targetKey.includes("/")) {
    const bareKey = Object.keys(data.loras).find(
      (k) => !k.includes("/") && k.toLowerCase() === baseLower
    );
    if (bareKey && bareKey !== targetKey) {
      const bareEntry = data.loras[bareKey];
      if (bareEntry && typeof bareEntry === "object") {
        prev = {
          ...bareEntry,
          ...prev,
          groups: Array.from(new Set([...(bareEntry.groups || []), ...(prev.groups || [])])),
          preview_images: Array.from(new Set([...(prev.preview_images || []), ...(bareEntry.preview_images || [])])),
          usage_count: Math.max(Number(bareEntry.usage_count || 0) || 0, Number(prev.usage_count || 0) || 0)
        };
      }
      delete data.loras[bareKey];
    }
  }
  const triggerWords = dedupTriggerWords(payload.triggerWords || payload.trainedWords || []);
  const infoText = buildInfoTextFromPayload(payload);
  const url =
    String(payload.pageUrl || payload.url || "").trim() ||
    (payload.modelId
      ? `https://civitai.red/models/${payload.modelId}${payload.versionId ? `?modelVersionId=${payload.versionId}` : ""}`
      : "");
  const strength = extractStrengthForOrganizer(payload);

  const existingGroups = Array.isArray(prev.groups) ? [...prev.groups] : [];
  let nextGroups = existingGroups;
  if (selectedGroup && selectedGroup !== "auto") {
    nextGroups = expandGroupsWithParents(Array.from(new Set([...existingGroups, selectedGroup])), data.groups);
  } else if (nextGroups.length === 0) {
    nextGroups = expandGroupsWithParents(classifyWangpGroups(targetKey, payload.title || "", infoText), data.groups);
  }

  const nextPreviews = Array.isArray(prev.preview_images) ? [...prev.preview_images] : [];
  if (previewFilename && !nextPreviews.includes(previewFilename)) {
    nextPreviews.unshift(previewFilename);
  }

  data.loras[targetKey] = {
    groups: nextGroups,
    display_name: prev.display_name || String(payload.title || "").trim(),
    trigger_words: prev.trigger_words || triggerWords,
    default_strength: prev.default_strength && String(prev.default_strength) !== "1" ? String(prev.default_strength) : strength,
    info: !prev.info || infoText.length > prev.info.length + 40 ? infoText || prev.info || "" : prev.info,
    url: prev.url || url,
    usage_count: Number(prev.usage_count || 0) || 0,
    preview_images: nextPreviews
  };

  return { data, targetKey, entry: data.loras[targetKey] };
}

// =========================================================================
// Browser File System Access API layer (IndexedDB persisted directory handle)
// =========================================================================

let cachedDbPromise = null;

function openHandleDb() {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });
  return cachedDbPromise;
}

async function loadWangpConfig() {
  try {
    const db = await openHandleDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(WANGP_CONFIG_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveWangpConfig(config) {
  const db = await openHandleDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(config, WANGP_CONFIG_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function tryGetDir(parent, parts, create = false) {
  let cur = parent;
  for (const part of parts) {
    try {
      cur = await cur.getDirectoryHandle(part, { create });
    } catch {
      return null;
    }
  }
  return cur;
}

async function detectPickedWangpKind(handle) {
  // Case 1: User picked WanGP root folder (e.g. E:\Wan2GP-v1.5)
  const organizerFromRoot = await tryGetDir(handle, ["plugins", "wan2gp-lora-organizer", "data"], false);
  if (organizerFromRoot) return "wangp_root";

  // Case 2: User picked plugins/wan2gp-lora-organizer
  const dataFromPlugin = await tryGetDir(handle, ["data"], false);
  if (dataFromPlugin) {
    try {
      await handle.getFileHandle("plugin.py", { create: false });
      return "plugin_root";
    } catch {}
  }

  // Case 3: User picked plugins/wan2gp-lora-organizer/data directly
  try {
    await handle.getFileHandle("Settings.json", { create: false });
    return "organizer_data";
  } catch {}
  for await (const entry of handle.values()) {
    if (entry.kind === "file" && entry.name.endsWith(".json")) {
      return "organizer_data";
    }
  }
  return "organizer_data";
}

export async function pickWangpDirectory() {
  if (!globalThis.showDirectoryPicker) {
    throw new Error("File System Access API is unavailable in this browser context.");
  }
  const pickedHandle = await globalThis.showDirectoryPicker({
    id: "wangp_lora_organizer_dir",
    mode: "readwrite"
  });
  const kind = await detectPickedWangpKind(pickedHandle);
  const config = {
    pickedHandle,
    pickedName: pickedHandle.name,
    kind,
    savedAt: new Date().toISOString()
  };
  await saveWangpConfig(config);
  return {
    configured: true,
    permission: "readwrite",
    pickedName: pickedHandle.name,
    kind,
    displayPath:
      kind === "wangp_root"
        ? `${pickedHandle.name} (WanGP root — auto-detects subfolders)`
        : `${pickedHandle.name} (Organizer data)`
  };
}

export async function getStoredWangpDirInfo() {
  const config = await loadWangpConfig();
  if (!config?.pickedHandle) {
    return { configured: false, permission: "none", pickedName: "", kind: "", displayPath: "" };
  }
  try {
    const rw = await config.pickedHandle.queryPermission({ mode: "readwrite" });
    const r = rw === "granted" ? "granted" : await config.pickedHandle.queryPermission({ mode: "read" });
    const kind = config.kind || "organizer_data";
    return {
      configured: true,
      permission: rw === "granted" ? "readwrite" : r === "granted" ? "read" : rw,
      pickedName: config.pickedName || config.pickedHandle.name,
      kind,
      displayPath:
        kind === "wangp_root"
          ? `${config.pickedName} (WanGP root)`
          : `${config.pickedName} (Organizer data)`
    };
  } catch {
    return { configured: false, permission: "none", pickedName: "", kind: "", displayPath: "" };
  }
}

export async function authorizeStoredWangpDir() {
  const config = await loadWangpConfig();
  if (!config?.pickedHandle) throw new Error("No WanGP folder selected yet.");
  const perm = await config.pickedHandle.requestPermission({ mode: "readwrite" });
  return perm === "granted";
}

export async function resolveWangpHandles({ create = false } = {}) {
  const config = await loadWangpConfig();
  if (!config?.pickedHandle) return { dataDir: null, lorasRoot: null, permission: "none", configured: false };
  const mode = create ? "readwrite" : "read";
  let perm;
  try {
    perm = await config.pickedHandle.queryPermission({ mode });
  } catch {
    return { dataDir: null, lorasRoot: null, permission: "none", configured: true };
  }
  if (perm !== "granted") return { dataDir: null, lorasRoot: null, permission: perm, configured: true };

  const kind = config.kind || "organizer_data";
  let dataDir = null;
  let lorasRoot = null;
  if (kind === "wangp_root") {
    dataDir = await tryGetDir(config.pickedHandle, ["plugins", "wan2gp-lora-organizer", "data"], create);
    lorasRoot = await tryGetDir(config.pickedHandle, ["loras"], false);
  } else if (kind === "plugin_root") {
    dataDir = await tryGetDir(config.pickedHandle, ["data"], create);
  } else {
    dataDir = config.pickedHandle;
  }
  return { dataDir, lorasRoot, kind, permission: "granted", configured: true };
}

async function scanModelLorasOnDisk(lorasRoot, modelKey) {
  const empty = {
    available: false,
    allRelPaths: [],
    relSet: new Set(),
    byBaseLower: new Map(),
    duplicateDownloads: [],
    inProgressBasenames: new Set()
  };
  if (!lorasRoot) return empty;
  const modelDir = await tryGetDir(lorasRoot, [modelKey], false);
  if (!modelDir) return empty;

  const allRelPaths = [];
  const byBaseLower = new Map();
  const inProgressBasenames = new Set();

  async function walk(dirHandle, prefix = "", depth = 0) {
    if (depth > 3) return;
    for await (const entry of dirHandle.values()) {
      if (entry.kind === "file") {
        const partialMatch = entry.name.match(PARTIAL_LORA_RE);
        if (partialMatch) {
          inProgressBasenames.add(partialMatch[1].toLowerCase());
        } else if (LORA_EXT_RE.test(entry.name)) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          allRelPaths.push(rel);
          const low = entry.name.toLowerCase();
          // Prefer subfolder match over root if duplicated
          if (!byBaseLower.has(low) || (rel.includes("/") && !byBaseLower.get(low).includes("/"))) {
            byBaseLower.set(low, rel);
          }
        }
      } else if (entry.kind === "directory") {
        await walk(entry, prefix ? `${prefix}/${entry.name}` : entry.name, depth + 1);
      }
    }
  }

  try {
    await walk(modelDir);
  } catch {
    return empty;
  }

  const baseSet = new Set(byBaseLower.keys());
  const duplicateDownloads = allRelPaths.filter((rel) => isDuplicateDownloadFilename(rel, baseSet));
  return {
    available: true,
    allRelPaths,
    relSet: new Set(allRelPaths),
    byBaseLower,
    duplicateDownloads,
    inProgressBasenames
  };
}

/**
 * Checks whether a given Civitai LoRA file is already present in WanGP's loras/<modelKey>/ directory
 * and/or categorized inside WanGP LoRA Organizer JSON.
 */
export async function inspectWangpLoraStatus(query = {}, modelKeyOverride = "auto") {
  const modelKey = inferWangpModelKey(query?.baseModel, modelKeyOverride);
  const { dataDir, lorasRoot, permission, configured } = await resolveWangpHandles({ create: false });
  if (!dataDir) {
    return {
      configured,
      permission,
      modelKey,
      onDisk: false,
      diskRel: "",
      inOrganizer: false,
      groups: [],
      displayName: ""
    };
  }

  const rawFile = String(query?.fileName || query?.rawStorageFileName || "").split(/[\\/]/).pop() || "";
  const baseLower = rawFile.toLowerCase();

  let diskRel = "";
  if (rawFile && lorasRoot) {
    const diskScan = await scanModelLorasOnDisk(lorasRoot, modelKey);
    if (diskScan.available) {
      diskRel = diskScan.byBaseLower.get(baseLower) || "";
    }
  }

  let entry = null;
  let matchedKey = diskRel;
  try {
    const fh = await dataDir.getFileHandle(`${modelKey}.json`, { create: false });
    const parsed = JSON.parse(await (await fh.getFile()).text());
    const loras = parsed?.loras || {};
    if (diskRel && loras[diskRel]) {
      entry = loras[diskRel];
      matchedKey = diskRel;
    } else if (baseLower) {
      const k =
        Object.keys(loras).find((x) => x.includes("/") && x.split("/").pop().toLowerCase() === baseLower) ||
        Object.keys(loras).find((x) => x.toLowerCase() === baseLower);
      if (k) {
        entry = loras[k];
        matchedKey = k;
      }
    }
  } catch {}

  return {
    configured: true,
    permission: "granted",
    modelKey,
    onDisk: Boolean(diskRel),
    diskRel,
    matchedKey,
    inOrganizer: Boolean(entry),
    groups: Array.isArray(entry?.groups) ? entry.groups : [],
    displayName: entry?.display_name || ""
  };
}

async function cleanUnusedPreviewImages(dataDir, modelKey, organizerData) {
  let removedImages = 0;
  const usedImages = new Set();
  for (const entry of Object.values(organizerData?.loras || {})) {
    for (const img of entry?.preview_images || []) {
      if (img) usedImages.add(String(img).toLowerCase());
    }
  }
  const imagesDir = await tryGetDir(dataDir, ["images", modelKey], false);
  if (!imagesDir) return 0;
  const toRemove = [];
  for await (const entry of imagesDir.values()) {
    if (entry.kind === "file" && !usedImages.has(entry.name.toLowerCase())) {
      toRemove.push(entry.name);
    }
  }
  for (const name of toRemove) {
    try {
      await imagesDir.removeEntry(name);
      removedImages++;
    } catch {}
  }
  return removedImages;
}

export async function listWangpGroups(modelKey = "minimax_h3") {
  const { dataDir } = await resolveWangpHandles({ create: false });
  if (!dataDir) return WANGP_DEFAULT_CATEGORIES;
  try {
    const fh = await dataDir.getFileHandle(`${modelKey}.json`, { create: false });
    const parsed = JSON.parse(await (await fh.getFile()).text());
    if (Array.isArray(parsed?.groups) && parsed.groups.length > 0) {
      return parsed.groups;
    }
  } catch {}
  return WANGP_DEFAULT_CATEGORIES;
}

async function savePreviewToWangpImages(dataDir, modelKey, loraKey, payload, archiveDir = null) {
  try {
    const baseName = String(loraKey || "").split("/").pop() || "preview";
    const stem = baseName.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 90) || "preview";
    const imagesDir = await tryGetDir(dataDir, ["images", modelKey], true);
    if (!imagesDir) return "";

    const media = Array.isArray(payload.media) ? payload.media : [];
    const firstImg = media.find((m) => !m.isVideo);
    const firstVid = media.find((m) => m.isVideo && m.posterUrl);

    let blob = null;
    let ext = "jpg";

    // 1. Try reading already-saved local image from archiveDir (instant, zero network!)
    if (archiveDir && firstImg?.localFileName) {
      try {
        const fh = await archiveDir.getFileHandle(firstImg.localFileName, { create: false });
        const f = await fh.getFile();
        if (f && f.size > 512) {
          blob = f;
          const rawExt = (firstImg.extension || firstImg.localFileName.split(".").pop() || "jpg").toLowerCase();
          ext = rawExt === "jpeg" ? "jpg" : rawExt;
        }
      } catch {}
    }

    // 2. Fallback: fetch image, video poster, or compact DB previewUrl
    if (!blob) {
      const fetchUrl =
        firstImg?.displayUrl ||
        firstImg?.downloadUrl ||
        firstVid?.posterUrl ||
        payload.previewUrl ||
        "";
      if (fetchUrl && /^https?:\/\//i.test(fetchUrl)) {
        try {
          const resp = await fetch(fetchUrl, { credentials: "omit" });
          const ct = resp.headers.get("content-type") || "";
          if (resp.ok && ct.toLowerCase().startsWith("image/")) {
            blob = await resp.blob();
            if (ct.includes("png")) ext = "png";
            else if (ct.includes("webp")) ext = "webp";
            else ext = "jpg";
          }
        } catch {}
      }
    }

    if (!blob || blob.size < 512) return "";
    const outName = sanitizeFilenamePreservingExt(`${stem}_01.${ext}`, 95);
    const destFh = await imagesDir.getFileHandle(outName, { create: true });
    const writable = await destFh.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
      return outName;
    } catch {
      await writable.abort().catch(() => {});
      return "";
    }
  } catch {
    return "";
  }
}

export async function syncPayloadsToWangp(
  payloads,
  {
    modelKeyOverride = "auto",
    selectedGroup = "",
    archiveDir = null,
    onlyExistingOnDisk = false,
    categorizeDiskFiles = false,
    autoMaintain = false
  } = {}
) {
  const { dataDir, lorasRoot, permission, configured } = await resolveWangpHandles({ create: true });
  if (!dataDir) {
    return { ok: false, code: "WANGP_NOT_AUTHORIZED", permission, configured };
  }

  const list = Array.isArray(payloads) ? payloads : [payloads];
  // Group valid payloads by resolved modelKey so each JSON file is read/written only once
  const byModel = new Map();
  let skippedInvalid = 0;
  for (const p of list) {
    if (!isValidSyncPayload(p)) {
      skippedInvalid++;
      continue;
    }
    const mk = inferWangpModelKey(p.baseModel, modelKeyOverride);
    if (!byModel.has(mk)) byModel.set(mk, []);
    byModel.get(mk).push(p);
  }

  // If categorizeDiskFiles is requested even when DB has no payloads for the default model, still scan it
  if ((categorizeDiskFiles || autoMaintain) && byModel.size === 0) {
    const fallbackKey = modelKeyOverride && modelKeyOverride !== "auto" ? modelKeyOverride : "minimax_h3";
    byModel.set(fallbackKey, []);
  }

  let updatedCount = 0;
  let skippedNotOnDisk = 0;
  let diskCategorized = 0;
  let prunedEntries = 0;
  let prunedImages = 0;
  const updatedKeys = [];
  const syncedDetails = [];
  const duplicateDownloads = [];

  for (const [modelKey, items] of byModel.entries()) {
    const jsonName = `${modelKey}.json`;
    let currentData = { groups: [], loras: {}, lora_order: {}, last_group: "All" };
    try {
      const fh = await dataDir.getFileHandle(jsonName, { create: false });
      currentData = JSON.parse(await (await fh.getFile()).text());
    } catch {}

    const diskScan = await scanModelLorasOnDisk(lorasRoot, modelKey);
    if (diskScan.duplicateDownloads.length > 0) {
      duplicateDownloads.push(...diskScan.duplicateDownloads);
    }
    const dupeSet = new Set(diskScan.duplicateDownloads);
    const protectedKeys = new Set();
    const protectedBasenames = new Set(diskScan.inProgressBasenames || []);
    let dirty = false;

    for (const payload of items) {
      const rawFile = String(payload.fileName || payload.rawStorageFileName || "").split(/[\\/]/).pop() || "";
      const baseLower = rawFile.toLowerCase();
      const diskRel = rawFile && diskScan.available ? diskScan.byBaseLower.get(baseLower) || "" : "";

      if (onlyExistingOnDisk && diskScan.available && !diskRel) {
        skippedNotOnDisk++;
        continue;
      }

      // Save preview thumbnail only if entry doesn't already have previews
      const existingKeys = Object.keys(currentData?.loras || {});
      const previewCandidateKey =
        diskRel ||
        existingKeys.find((k) => k.includes("/") && k.split("/").pop().toLowerCase() === baseLower) ||
        existingKeys.find((k) => k.toLowerCase() === baseLower) ||
        rawFile;
      const existingEntry = currentData?.loras?.[previewCandidateKey];
      let previewName = "";
      if (!existingEntry?.preview_images?.length) {
        previewName = await savePreviewToWangpImages(dataDir, modelKey, previewCandidateKey || payload.title, payload, archiveDir);
      }

      const merged = mergePayloadIntoOrganizerData(currentData, payload, {
        resolvedRelPath: diskRel,
        selectedGroup,
        previewFilename: previewName
      });
      currentData = merged.data;
      protectedKeys.add(merged.targetKey);
      if (baseLower) protectedBasenames.add(baseLower);
      dirty = true;
      updatedCount++;
      updatedKeys.push(`${modelKey}:${merged.targetKey}`);
      syncedDetails.push({
        modelKey,
        targetKey: merged.targetKey,
        displayName: merged.entry.display_name || merged.targetKey,
        groups: merged.entry.groups || []
      });
    }

    // Auto-categorize uncategorized disk LoRAs (e.g. HuggingFace / renamed files)
    if ((categorizeDiskFiles || autoMaintain) && diskScan.available) {
      for (const rel of diskScan.allRelPaths) {
        if (dupeSet.has(rel)) continue;
        const existing = currentData?.loras?.[rel];
        if (existing && Array.isArray(existing.groups) && existing.groups.length > 0) continue;
        const baseName = rel.split("/").pop() || rel;
        const stem = baseName.replace(/\.[^.]+$/, "");
        const merged = mergePayloadIntoOrganizerData(
          currentData,
          { title: existing?.display_name || "", fileName: baseName },
          { resolvedRelPath: rel, selectedGroup: "" }
        );
        if (!existing?.display_name) {
          merged.data.loras[merged.targetKey].display_name = stem.replace(/[_]+/g, " ").trim();
        }
        currentData = merged.data;
        dirty = true;
        diskCategorized++;
      }
    }

    // Quietly prune entries deleted from disk while protecting just-synced & in-progress downloads
    if (autoMaintain && diskScan.available) {
      const pruned = pruneOrganizerOrphansData(currentData, diskScan.relSet, {
        protectedKeys,
        protectedBasenames
      });
      if (pruned.removedKeys.length > 0) {
        currentData = pruned.data;
        prunedEntries += pruned.removedKeys.length;
        dirty = true;
      }
    }

    if (dirty) {
      const outFh = await dataDir.getFileHandle(jsonName, { create: true });
      const writable = await outFh.createWritable();
      try {
        await writable.write(JSON.stringify(currentData, null, 2));
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    }

    if (autoMaintain && diskScan.available && prunedEntries > 0) {
      prunedImages += await cleanUnusedPreviewImages(dataDir, modelKey, currentData);
    }
  }

  return {
    ok: true,
    updatedCount,
    skippedNotOnDisk,
    skippedInvalid,
    diskCategorized,
    prunedEntries,
    prunedImages,
    duplicateDownloads,
    updatedKeys,
    syncedDetails
  };
}

/**
 * Removes orphan entries from <modelKey>.json and unreferenced preview images from data/images/<modelKey>/
 * for LoRAs whose .safetensors files are no longer present on disk.
 */
export async function pruneWangpOrphans(modelKey = "minimax_h3") {
  const { dataDir, lorasRoot, permission, configured } = await resolveWangpHandles({ create: true });
  if (!dataDir) {
    return { ok: false, code: "WANGP_NOT_AUTHORIZED", permission, configured };
  }
  if (!lorasRoot) {
    return { ok: false, code: "WANGP_NEEDS_ROOT" };
  }

  const diskScan = await scanModelLorasOnDisk(lorasRoot, modelKey);
  if (!diskScan.available) {
    return { ok: false, code: "WANGP_NEEDS_ROOT" };
  }

  const jsonName = `${modelKey}.json`;
  let currentData;
  try {
    const fh = await dataDir.getFileHandle(jsonName, { create: false });
    currentData = JSON.parse(await (await fh.getFile()).text());
  } catch {
    return { ok: true, removedEntries: 0, removedImages: 0, duplicateDownloads: diskScan.duplicateDownloads };
  }

  const { data: prunedData, removedKeys } = pruneOrganizerOrphansData(currentData, diskScan.relSet, {
    protectedBasenames: diskScan.inProgressBasenames
  });

  if (removedKeys.length > 0) {
    const outFh = await dataDir.getFileHandle(jsonName, { create: true });
    const writable = await outFh.createWritable();
    try {
      await writable.write(JSON.stringify(prunedData, null, 2));
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
  }

  const removedImages = await cleanUnusedPreviewImages(dataDir, modelKey, prunedData);

  return {
    ok: true,
    removedEntries: removedKeys.length,
    removedKeys,
    removedImages,
    duplicateDownloads: diskScan.duplicateDownloads
  };
}
