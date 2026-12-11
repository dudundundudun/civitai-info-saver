import { isCivitaiModelUrl } from "./src/shared/folders.js";
import { resolveLang, t } from "./src/shared/i18n.js";
import { buildLoraTag, escapeHtml } from "./src/shared/sanitize.js";
import { getSettings, updateSettings } from "./src/shared/settings.js";
import { getAllRecords } from "./src/storage/databaseRepo.js";
import { authorizeStoredDir, getStoredDirInfo, pickRootDirectory } from "./src/storage/fsAccess.js";
import {
  authorizeStoredWangpDir,
  getStoredWangpDirInfo,
  listWangpGroups,
  pickWangpDirectory,
  pruneWangpOrphans,
  syncPayloadsToWangp
} from "./src/storage/wangpSync.js";

let currentLang = "en";
let currentSettings = null;
let allRecords = [];
let activeTab = null;
let activeJobId = null;
let currentLoraTag = "";

function showToast(msg) {
  const el = document.getElementById("sp-toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__spToast);
  window.__spToast = setTimeout(() => el.classList.remove("show"), 1800);
}

async function refreshWangpCard() {
  const info = await getStoredWangpDirInfo();
  const badge = document.getElementById("sp-wangp-badge");
  const pathEl = document.getElementById("sp-wangp-path");
  const authBtn = document.getElementById("sp-wangp-auth");
  const pickBtn = document.getElementById("sp-wangp-pick");
  const hdrEl = document.getElementById("sp-wangp-hdr");
  const autoLbl = document.getElementById("sp-wangp-autosync-label");
  const onlyDiskLbl = document.getElementById("sp-wangp-onlydisk-label");
  const grpLbl = document.getElementById("sp-wangp-group-label");
  const syncAllBtn = document.getElementById("sp-wangp-sync-all");
  const pruneBtn = document.getElementById("sp-wangp-prune");

  if (hdrEl) hdrEl.textContent = `🎬 ${t(currentLang, "wangpTitle")}`;
  if (pickBtn) pickBtn.textContent = t(currentLang, "wangpPickBtn");
  if (autoLbl) autoLbl.textContent = t(currentLang, "wangpAutoSync");
  if (onlyDiskLbl) onlyDiskLbl.textContent = t(currentLang, "wangpOnlyOnDisk");
  if (grpLbl) grpLbl.textContent = t(currentLang, "wangpGroupLabel");
  if (syncAllBtn) syncAllBtn.textContent = t(currentLang, "wangpSyncAllBtn");
  if (pruneBtn) pruneBtn.textContent = t(currentLang, "wangpPruneBtn");

  if (!info.configured) {
    badge.className = "badge badge-amber";
    badge.textContent = "Not set";
    pathEl.textContent = t(currentLang, "wangpNotSet");
    authBtn.style.display = "none";
  } else if (info.permission === "readwrite") {
    badge.className = "badge badge-green";
    badge.textContent = "Ready (RW)";
    pathEl.textContent = t(currentLang, "wangpReady", { path: info.displayPath });
    authBtn.style.display = "none";
  } else {
    badge.className = "badge badge-amber";
    badge.textContent = "Needs Access";
    pathEl.textContent = t(currentLang, "wangpNeedsPerm", { path: info.displayPath });
    authBtn.style.display = "inline-flex";
  }

  const groupSel = document.getElementById("sp-wangp-group");
  if (groupSel) {
    const groups = await listWangpGroups(currentSettings.wangpModelKey === "auto" ? "minimax_h3" : currentSettings.wangpModelKey);
    const savedVal = currentSettings.wangpDefaultGroup || "";
    const autoLabel = currentLang === "ru" ? "Авто (умный подбор)" : "Auto (smart)";
    groupSel.innerHTML =
      `<option value="">${escapeHtml(autoLabel)}</option>` +
      groups
        .map((g) => {
          const indent = g.level > 0 ? "└─ " : "";
          return `<option value="${escapeHtml(g.name)}">${indent}${escapeHtml(g.name)}</option>`;
        })
        .join("");
    groupSel.value = savedVal;
  }
}

async function refreshFolderCard() {
  const info = await getStoredDirInfo(currentSettings.rootFolder);
  const badge = document.getElementById("sp-perm-badge");
  const pathEl = document.getElementById("sp-folder-path");
  const authBtn = document.getElementById("sp-auth-folder");

  if (!info.configured) {
    badge.className = "badge badge-amber";
    badge.textContent = "Not set";
    pathEl.textContent = t(currentLang, "folderNotSelected");
    authBtn.style.display = "none";
  } else if (info.permission === "readwrite") {
    badge.className = "badge badge-green";
    badge.textContent = "Ready (RW)";
    pathEl.textContent = t(currentLang, "folderReady", { path: info.displayRootPath });
    authBtn.style.display = "none";
  } else {
    badge.className = "badge badge-amber";
    badge.textContent = "Needs Access";
    pathEl.textContent = t(currentLang, "folderNeedsPerm", { path: info.displayRootPath });
    authBtn.style.display = "inline-flex";
  }
}

async function refreshActiveTabModel() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  const infoEl = document.getElementById("sp-active-model");
  const actionsEl = document.getElementById("sp-active-actions");

  if (!tab?.id || !isCivitaiModelUrl(tab.url)) {
    infoEl.textContent = t(currentLang, "notOnModelPage");
    actionsEl.style.display = "none";
    currentLoraTag = "";
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "CIS_GET_ACTIVE_MODEL" });
    if (!res?.ok) {
      infoEl.textContent = tab.title || tab.url;
      actionsEl.style.display = "flex";
      return;
    }
    const m = res.meta || {};
    currentLoraTag = buildLoraTag(m.fileName, m.usageTips);
    infoEl.innerHTML = `<strong style="color:#fff;">${escapeHtml(m.title || "Model")}</strong> <span class="badge">${escapeHtml(m.versionName || "v1")}</span> <span class="badge">${escapeHtml(m.baseModel || "")}</span>`;
    actionsEl.style.display = "flex";
  } catch (e) {
    infoEl.textContent = tab.title || "Reload Civitai tab (F5)";
    actionsEl.style.display = "flex";
  }
}

function renderMiniDb() {
  const q = (document.getElementById("sp-db-search").value || "").toLowerCase().trim();
  const filtered = allRecords
    .filter((r) => {
      if (!q) return true;
      return [r.title, r.versionName, r.fileName, r.baseModel, (r.triggerWords || []).join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(q);
    })
    .slice(0, 30);

  const list = document.getElementById("sp-db-list");
  if (filtered.length === 0) {
    list.innerHTML = `<div class="muted" style="padding:10px;text-align:center;">No saved models match.</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((r) => {
      const loraTag = buildLoraTag(r.fileName, r.usageTips);
      const triggers = (r.triggerWords || []).join(", ");
      return `
        <div class="db-mini-item">
          <div class="db-mini-title">${r.favorite ? "★ " : ""}${escapeHtml(r.title)}</div>
          <div class="muted">${escapeHtml(r.baseModel)} • ${escapeHtml(r.versionName)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:2px;">
            <button type="button" class="chip-btn" data-copy="${escapeHtml(loraTag)}">${escapeHtml(loraTag)}</button>
            ${triggers ? `<button type="button" class="chip-btn" data-copy="${escapeHtml(triggers)}" style="color:#74c0fc;">Triggers</button>` : ""}
            <button type="button" class="chip-btn" data-wangp-idx="${escapeHtml(r.key || `${r.modelId}_${r.versionId}`)}" style="color:#ffd43b;">→ WanGP</button>
          </div>
        </div>`;
    })
    .join("");
}

function syncSettingsControls() {
  const keys = [
    "saveHtml", "saveMd", "saveTxt", "saveJson", "saveCivitaiInfo",
    "obsidianFrontmatter", "saveMedia", "includeVideos", "skipExistingMedia", "saveWebuiPreview",
    "autoSyncWanGP", "wangpOnlyExistingOnDisk"
  ];
  for (const k of keys) {
    const el = document.getElementById(`sp-${k}`);
    if (el) el.checked = Boolean(currentSettings[k]);
  }
  document.getElementById("sp-saveMode").value = currentSettings.saveMode;
  document.getElementById("sp-rootFolder").value = currentSettings.rootFolder;
  document.getElementById("sp-folderPreset").value = currentSettings.folderPreset;
}

async function initUnifiedPickMode(params, mode) {
  document.getElementById("main-sp-view").style.display = "none";
  document.getElementById("pick-mode-view").style.display = "block";

  const scope = params.get("scope") || (mode === "pick_wangp" ? "wangp" : "unified");
  const isWangpOnly = mode === "pick_wangp" || scope === "wangp";
  const showArchive = !isWangpOnly && !currentSettings.quickWangpOnlyMode && currentSettings.saveMode === "direct_documents";
  const showWangp = isWangpOnly || scope === "unified" || Boolean(currentSettings.autoSyncWanGP);

  document.getElementById("pick-title").textContent = isWangpOnly
    ? t(currentLang, "widgetWangpPickTitle")
    : t(currentLang, "unifiedPickTitle");
  document.getElementById("pick-desc").textContent = isWangpOnly
    ? t(currentLang, "widgetWangpPickDesc")
    : t(currentLang, "unifiedPickDesc");
  document.getElementById("pick-archive-lbl").textContent = t(currentLang, "unifiedPickArchiveLabel");
  document.getElementById("pick-wangp-lbl").textContent = `🎬 ${t(currentLang, "unifiedPickWangpLabel")}`;
  document.getElementById("pick-select-btn").textContent = t(currentLang, "chooseFolder");
  document.getElementById("pick-authorize-btn").textContent = t(currentLang, "authorizeFolder");
  document.getElementById("pick-wangp-select-btn").textContent = t(currentLang, "widgetWangpPickBtn");
  document.getElementById("pick-wangp-auth-btn").textContent = t(currentLang, "authorizeFolder");
  document.getElementById("pick-cancel-btn").textContent = t(currentLang, "pickCancel");

  const archSec = document.getElementById("pick-archive-section");
  const wpSec = document.getElementById("pick-wangp-section");
  archSec.style.display = showArchive ? "block" : "none";
  wpSec.style.display = showWangp ? "block" : "none";

  const statusEl = document.getElementById("pick-status");
  const targetTabId = params.get("tabId") ? Number(params.get("tabId")) : null;
  const autoResume = params.get("autoResume") === "1";
  const resumeAction = params.get("resumeAction") || "";

  let archiveReady = !showArchive;
  let wangpReady = !showWangp;

  const refreshState = async () => {
    if (showArchive) {
      const info = await getStoredDirInfo(currentSettings.rootFolder);
      const badge = document.getElementById("pick-archive-badge");
      const pathEl = document.getElementById("pick-current-path");
      const authBtn = document.getElementById("pick-authorize-btn");
      archiveReady = info.configured && info.permission === "readwrite";
      pathEl.textContent = info.configured ? info.displayRootPath : (currentSettings.rootFolder || "civitred");
      if (archiveReady) {
        badge.className = "badge badge-green";
        badge.textContent = `✓ ${t(currentLang, "unifiedPickReady")}`;
        authBtn.style.display = "none";
      } else {
        badge.className = "badge badge-amber";
        badge.textContent = info.configured ? "Needs Access" : "Not set";
        authBtn.style.display = info.configured ? "inline-flex" : "none";
      }
    }

    if (showWangp) {
      const wp = await getStoredWangpDirInfo();
      const badge = document.getElementById("pick-wangp-badge");
      const pathEl = document.getElementById("pick-wangp-path");
      const authBtn = document.getElementById("pick-wangp-auth-btn");
      // If WanGP was never configured and we're in general archive pick mode, don't block auto-close
      const wangpRequired = isWangpOnly || wp.configured;
      wangpReady = !wangpRequired || (wp.configured && wp.permission === "readwrite");
      pathEl.textContent = wp.configured ? (wp.displayPath || wp.pickedName) : "E:\\Wan2GP-v1.5";
      if (wp.configured && wp.permission === "readwrite") {
        badge.className = "badge badge-green";
        badge.textContent = `✓ ${t(currentLang, "unifiedPickReady")}`;
        authBtn.style.display = "none";
      } else {
        badge.className = "badge badge-amber";
        badge.textContent = wp.configured ? "Needs Access" : "Not set";
        authBtn.style.display = wp.configured ? "inline-flex" : "none";
      }
    }
  };

  const checkAutoClose = async () => {
    await refreshState();
    if (archiveReady && wangpReady) {
      statusEl.textContent = t(currentLang, "pickDone");
      if (showArchive) {
        await chrome.runtime.sendMessage({
          type: "CIS_NOTIFY_FS_UPDATED",
          tabId: targetTabId,
          autoResume: autoResume && !resumeAction
        });
      }
      if (showWangp) {
        await chrome.runtime.sendMessage({
          type: "CIS_NOTIFY_WANGP_UPDATED",
          tabId: targetTabId,
          resumeAction
        });
      }
      setTimeout(() => window.close(), 280);
    }
  };

  await refreshState();

  document.getElementById("pick-authorize-btn").addEventListener("click", async () => {
    try {
      const ok = await authorizeStoredDir();
      if (ok) await checkAutoClose();
      else statusEl.textContent = "Permission was not granted.";
    } catch (err) {
      statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("pick-select-btn").addEventListener("click", async () => {
    try {
      await pickRootDirectory(currentSettings.rootFolder);
      await checkAutoClose();
    } catch (err) {
      if (err?.name !== "AbortError") statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("pick-wangp-auth-btn").addEventListener("click", async () => {
    try {
      const ok = await authorizeStoredWangpDir();
      if (ok) await checkAutoClose();
      else statusEl.textContent = "Permission was not granted.";
    } catch (err) {
      statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("pick-wangp-select-btn").addEventListener("click", async () => {
    try {
      await pickWangpDirectory();
      await checkAutoClose();
    } catch (err) {
      if (err?.name !== "AbortError") statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("pick-cancel-btn").addEventListener("click", () => window.close());
}

document.addEventListener("DOMContentLoaded", async () => {
  currentSettings = await getSettings();
  currentLang = resolveLang(currentSettings.language);

  const params = new URLSearchParams(location.search);
  const mode = params.get("mode");
  if (mode === "pick" || mode === "pick_wangp") {
    await initUnifiedPickMode(params, mode);
    return;
  }

  allRecords = await getAllRecords();
  document.getElementById("sp-db-badge").textContent = t(currentLang, "savedCount", { count: allRecords.length });
  syncSettingsControls();
  await Promise.all([refreshFolderCard(), refreshWangpCard(), refreshActiveTabModel()]);
  renderMiniDb();

  document.getElementById("sp-open-db").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("database.html") });
  });

  document.getElementById("sp-pick-folder").addEventListener("click", async () => {
    try {
      await pickRootDirectory(currentSettings.rootFolder);
      await refreshFolderCard();
      await chrome.runtime.sendMessage({ type: "CIS_NOTIFY_FS_UPDATED" });
      showToast(t(currentLang, "pickDone"));
    } catch (err) {
      if (err?.name !== "AbortError") showToast(err?.message || "Folder pick failed");
    }
  });

  document.getElementById("sp-auth-folder").addEventListener("click", async () => {
    try {
      const ok = await authorizeStoredDir();
      await refreshFolderCard();
      if (ok) await chrome.runtime.sendMessage({ type: "CIS_NOTIFY_FS_UPDATED" });
    } catch (err) {
      showToast(err?.message || "Authorization failed");
    }
  });

  document.getElementById("sp-wangp-pick").addEventListener("click", async () => {
    try {
      await pickWangpDirectory();
      await refreshWangpCard();
      await chrome.runtime.sendMessage({ type: "CIS_NOTIFY_WANGP_UPDATED" });
      showToast("WanGP connected!");
    } catch (err) {
      if (err?.name !== "AbortError") showToast(err?.message || "Folder pick failed");
    }
  });

  document.getElementById("sp-wangp-auth").addEventListener("click", async () => {
    try {
      const ok = await authorizeStoredWangpDir();
      await refreshWangpCard();
      if (ok) await chrome.runtime.sendMessage({ type: "CIS_NOTIFY_WANGP_UPDATED" });
      showToast("WanGP access granted!");
    } catch (err) {
      showToast(err?.message || "Authorization failed");
    }
  });

  document.getElementById("sp-wangp-group").addEventListener("change", async (e) => {
    currentSettings = await updateSettings({ wangpDefaultGroup: e.target.value || "" });
  });

  document.getElementById("sp-wangp-sync-all").addEventListener("click", async () => {
    const statusEl = document.getElementById("sp-wangp-status");
    statusEl.textContent = currentLang === "ru" ? "Синхронизация..." : "Syncing...";
    try {
      const res = await syncPayloadsToWangp(allRecords, {
        modelKeyOverride: currentSettings.wangpModelKey || "auto",
        selectedGroup: currentSettings.wangpDefaultGroup || "",
        onlyExistingOnDisk: currentSettings.wangpOnlyExistingOnDisk !== false,
        categorizeDiskFiles: true
      });
      if (res?.ok) {
        const extras = [];
        if (res.skippedNotOnDisk > 0) {
          extras.push(
            currentLang === "ru"
              ? `пропущено не на диске: ${res.skippedNotOnDisk}`
              : `skipped not on disk: ${res.skippedNotOnDisk}`
          );
        }
        if (res.diskCategorized > 0) {
          extras.push(
            currentLang === "ru"
              ? `разобрано новых с диска: ${res.diskCategorized}`
              : `auto-categorized on disk: ${res.diskCategorized}`
          );
        }
        let msg = t(currentLang, "wangpSyncDone", { count: res.updatedCount });
        if (extras.length > 0) msg += ` (${extras.join(", ")})`;
        if (Array.isArray(res.duplicateDownloads) && res.duplicateDownloads.length > 0) {
          msg += ` ${t(currentLang, "wangpDupesWarn", { files: res.duplicateDownloads.slice(0, 3).join(", ") })}`;
        }
        statusEl.textContent = msg;
        showToast(t(currentLang, "wangpSyncDone", { count: res.updatedCount }));
      } else {
        statusEl.textContent = t(currentLang, "wangpSyncNeedFolder");
      }
    } catch (err) {
      statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("sp-wangp-prune")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("sp-wangp-status");
    statusEl.textContent = currentLang === "ru" ? "Проверка папки WanGP..." : "Checking WanGP folder...";
    try {
      const modelKey = currentSettings.wangpModelKey === "auto" ? "minimax_h3" : currentSettings.wangpModelKey;
      const res = await pruneWangpOrphans(modelKey);
      if (res?.ok) {
        let msg =
          res.removedEntries > 0 || res.removedImages > 0
            ? t(currentLang, "wangpPruneDone", { removed: res.removedEntries, images: res.removedImages })
            : t(currentLang, "wangpPruneNothing");
        if (Array.isArray(res.duplicateDownloads) && res.duplicateDownloads.length > 0) {
          msg += ` ${t(currentLang, "wangpDupesWarn", { files: res.duplicateDownloads.slice(0, 3).join(", ") })}`;
        }
        statusEl.textContent = msg;
        showToast(msg);
      } else if (res?.code === "WANGP_NEEDS_ROOT") {
        statusEl.textContent = t(currentLang, "wangpPruneNeedRoot");
      } else {
        statusEl.textContent = t(currentLang, "wangpSyncNeedFolder");
      }
    } catch (err) {
      statusEl.textContent = err?.message || String(err);
    }
  });

  document.getElementById("sp-copy-lora").addEventListener("click", async () => {
    if (!currentLoraTag) return;
    await navigator.clipboard.writeText(currentLoraTag);
    showToast(t(currentLang, "copiedToast"));
  });

  document.getElementById("sp-save-btn").addEventListener("click", async () => {
    if (!activeTab?.id) return;
    activeJobId = crypto.randomUUID();
    const cancelBtn = document.getElementById("sp-cancel-btn");
    const progWrap = document.getElementById("sp-progress-wrap");
    const statusEl = document.getElementById("sp-save-status");
    cancelBtn.style.display = "inline-flex";
    progWrap.style.display = "block";
    statusEl.textContent = t(currentLang, "savingExtract");

    try {
      const res = await chrome.tabs.sendMessage(activeTab.id, {
        type: "CIS_TRIGGER_SAVE_FROM_POPUP",
        jobId: activeJobId
      });
      if (res?.ok) {
        const wp = res.result?.wangpSync;
        const wpNote = wp?.ok
          ? ` • ${t(currentLang, "wangpStatusSynced")}`
          : wp?.code === "WANGP_NOT_AUTHORIZED" && wp?.configured
            ? ` • ${t(currentLang, "wangpStatusNeedsPerm")}`
            : "";
        statusEl.textContent = `${t(currentLang, "savingDone", {
          files: res.result.filesSaved,
          media: res.result.mediaSaved,
          skipped: res.result.skippedMedia ? ` (+${res.result.skippedMedia})` : "",
          path: res.result.subfolder,
          total: res.result.totalInDb
        })}${wpNote}`;
      } else if (res?.cancelled) {
        statusEl.textContent = t(currentLang, "savingCancelled", { done: 0, total: "?" });
      } else if (res?.code !== "PICKER_OPENED") {
        statusEl.textContent = t(currentLang, "savingError", { error: res?.error || "Failed" });
      }
    } catch (err) {
      statusEl.textContent = t(currentLang, "savingError", { error: err?.message || String(err) });
    } finally {
      cancelBtn.style.display = "none";
      progWrap.style.display = "none";
      activeJobId = null;
    }
  });

  document.getElementById("sp-cancel-btn").addEventListener("click", () => {
    if (activeJobId) chrome.runtime.sendMessage({ type: "CIS_CANCEL_SAVE", jobId: activeJobId });
  });

  document.getElementById("sp-db-search").addEventListener("input", renderMiniDb);
  document.getElementById("sp-db-list").addEventListener("click", async (e) => {
    const wpBtn = e.target.closest("button[data-wangp-idx]");
    if (wpBtn) {
      const recKey = wpBtn.getAttribute("data-wangp-idx");
      const rec = allRecords.find((r) => (r.key || `${r.modelId}_${r.versionId}`) === recKey);
      if (!rec) return;
      try {
        const res = await syncPayloadsToWangp([rec], {
          modelKeyOverride: currentSettings.wangpModelKey || "auto",
          selectedGroup: currentSettings.wangpDefaultGroup || ""
        });
        if (res?.ok) showToast(t(currentLang, "wangpSyncDone", { count: res.updatedCount }));
        else showToast(t(currentLang, "wangpSyncNeedFolder"));
      } catch (err) {
        showToast(err?.message || "Sync failed");
      }
      return;
    }
    const btn = e.target.closest("button[data-copy]");
    if (!btn) return;
    await navigator.clipboard.writeText(btn.getAttribute("data-copy") || "");
    showToast(t(currentLang, "copiedToast"));
  });

  const keys = [
    "saveHtml", "saveMd", "saveTxt", "saveJson", "saveCivitaiInfo",
    "obsidianFrontmatter", "saveMedia", "includeVideos", "skipExistingMedia", "saveWebuiPreview",
    "autoSyncWanGP", "wangpOnlyExistingOnDisk"
  ];
  for (const k of keys) {
    document.getElementById(`sp-${k}`)?.addEventListener("change", async (e) => {
      currentSettings = await updateSettings({ [k]: e.target.checked });
    });
  }
  document.getElementById("sp-saveMode").addEventListener("change", async (e) => {
    currentSettings = await updateSettings({ saveMode: e.target.value });
  });
  document.getElementById("sp-folderPreset").addEventListener("change", async (e) => {
    currentSettings = await updateSettings({ folderPreset: e.target.value });
  });
  let rootTimer = null;
  document.getElementById("sp-rootFolder").addEventListener("input", (e) => {
    clearTimeout(rootTimer);
    const val = e.target.value.trim() || "civitred";
    rootTimer = setTimeout(async () => {
      currentSettings = await updateSettings({ rootFolder: val });
      await refreshFolderCard();
    }, 250);
  });

  chrome.tabs.onActivated.addListener(refreshActiveTabModel);
  chrome.tabs.onUpdated.addListener((_, changeInfo) => {
    if (changeInfo.url || changeInfo.status === "complete") refreshActiveTabModel();
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local") return;
    if (changes.cisSettings?.newValue) {
      currentSettings = changes.cisSettings.newValue;
      currentLang = resolveLang(currentSettings.language);
      syncSettingsControls();
      await Promise.all([refreshFolderCard(), refreshWangpCard()]);
    }
    if (changes.cisDatabase?.newValue) {
      allRecords = await getAllRecords();
      document.getElementById("sp-db-badge").textContent = t(currentLang, "savedCount", { count: allRecords.length });
      renderMiniDb();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.target !== "ui") return;
    if (msg.type === "CIS_FS_HANDLE_UPDATED") refreshFolderCard();
    if (msg.type === "CIS_WANGP_HANDLE_UPDATED") refreshWangpCard();
    if (msg.type === "CIS_SAVE_PROGRESS" && msg.progress) {
      const p = msg.progress;
      const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 15;
      document.getElementById("sp-progress-fill").style.width = `${pct}%`;
      document.getElementById("sp-progress-text").textContent = `${p.done}/${p.total} (${((p.bytesDownloaded || 0) / 1048576).toFixed(1)} MB)`;
    }
  });
});
