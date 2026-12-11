(() => {
  const ROOT = (globalThis.__CIS__ = globalThis.__CIS__ || {});
  const { scraper, widget } = ROOT;

  let currentSettings = null;
  let currentMessages = {};
  let forceFloatingMode = false;
  let widgetApi = null;
  let activeJobId = null;
  let lastUrl = location.href;
  let lastCheckedUrl = "";
  let checkSeq = 0;
  let injectTimer = null;
  let domObserver = null;

  function msg(key, params = {}) {
    return widget.formatMsg(currentMessages, key, params);
  }

  function formatRuntimeError(err) {
    const raw = err?.message || String(err || "Unknown error");
    if (/Extension context invalidated/i.test(raw)) {
      const translated = msg("contextInvalidated");
      if (translated && translated !== "contextInvalidated") return translated;
      return "Расширение было обновлено — обновите эту вкладку Civitai (F5) и попробуйте снова.";
    }
    return raw;
  }

  function formatWangpSuffix(wangpSync) {
    if (!wangpSync) return "";
    if (wangpSync.ok) {
      const parts = [];
      const grps = wangpSync.syncedDetails?.[0]?.groups;
      parts.push(grps?.length ? `${msg("wangpStatusSynced")} [${grps.join(", ")}]` : msg("wangpStatusSynced"));
      if (wangpSync.diskCategorized > 0) parts.push(`+${wangpSync.diskCategorized} disk`);
      if (wangpSync.prunedEntries > 0) parts.push(`🧹 -${wangpSync.prunedEntries}`);
      if (Array.isArray(wangpSync.duplicateDownloads) && wangpSync.duplicateDownloads.length > 0) {
        parts.push(msg("wangpDupesWarn", { files: wangpSync.duplicateDownloads.slice(0, 2).join(", ") }));
      }
      return ` • ${parts.join(" · ")}`;
    }
    if (wangpSync.code === "WANGP_NOT_AUTHORIZED" && wangpSync.configured) {
      return ` • ${msg("wangpStatusNeedsPerm")}`;
    }
    if (wangpSync.error) {
      return ` • ${msg("wangpStatusError", { error: wangpSync.error })}`;
    }
    return "";
  }

  async function refreshExistingStatus() {
    if (!widgetApi || !location.pathname.startsWith("/models/")) return;
    const seq = ++checkSeq;
    const meta = await scraper.getQuickModelMetaForCheck();
    if (!meta || seq !== checkSeq) return;

    try {
      const res = await chrome.runtime.sendMessage({
        type: "CIS_CHECK_EXISTING",
        query: meta
      });
      if (seq !== checkSeq || !res?.ok) return;
      if (res.settings) currentSettings = res.settings;
      widgetApi.syncSettings(currentSettings, currentMessages);
      widgetApi.updateDuplicateBanner(res, currentSettings);
    } catch (e) {
      // Extension context may be reloading
    }
  }

  async function executeSave(onlyMediaIndices = null, customJobId = null) {
    if (!location.pathname.startsWith("/models/")) {
      return { ok: false, error: "Not on a Civitai model page" };
    }
    if (activeJobId) {
      return { ok: false, error: "Save already in progress" };
    }
    if (!widgetApi) mountOrUpdateWidget();

    const jobId = customJobId || crypto.randomUUID();
    activeJobId = jobId;
    widgetApi.setSavingState(true, msg("savingExtract"));
    widgetApi.setStatus(msg("savingExtract"));

    try {
      const payload = await scraper.extractModelPayload();
      const res = await chrome.runtime.sendMessage({
        type: "CIS_START_SAVE",
        jobId,
        payload,
        onlyMediaIndices
      });

      if (res?.code === "PICKER_OPENED") {
        widgetApi.setSavingState(false);
        widgetApi.setStatus(msg("pickTitle"));
        return res;
      }

      handleSaveCompletion(res);
      return res;
    } catch (err) {
      const friendly = formatRuntimeError(err);
      widgetApi.setSavingState(false);
      widgetApi.setStatus(msg("savingError", { error: friendly }), true);
      activeJobId = null;
      return { ok: false, error: friendly };
    }
  }

  function handleSaveCompletion(res) {
    if (!widgetApi) return;
    widgetApi.setSavingState(false);
    activeJobId = null;

    if (res?.cancelled) {
      widgetApi.setStatus(msg("savingCancelled", { done: res.result?.mediaSaved || 0, total: "?" }));
      refreshExistingStatus();
      return;
    }

    if (!res?.ok) {
      widgetApi.setStatus(msg("savingError", { error: res?.error || "Failed" }), true);
      refreshExistingStatus();
      return;
    }

    const r = res.result || {};
    const skipped = r.skippedMedia ? ` (+${r.skippedMedia} skipped)` : "";
    const wangpNote = formatWangpSuffix(r.wangpSync);
    widgetApi.setFailedIndices(r.failedIndices || []);

    if (Array.isArray(r.errors) && r.errors.length > 0) {
      widgetApi.setStatus(
        `${msg("savingPartial", {
          errCount: r.errors.length,
          files: r.filesSaved,
          media: r.mediaSaved,
          skipped
        })} ${r.errors.slice(0, 3).join("; ")}${wangpNote}`,
        true
      );
    } else {
      widgetApi.flashSuccessButton(r.subfolder || "Saved");
      widgetApi.setStatus(
        `${msg("savingDone", {
          files: r.filesSaved,
          media: r.mediaSaved,
          skipped,
          path: r.subfolder,
          total: r.totalInDb || 1
        })}${wangpNote}`
      );
    }

    setTimeout(() => refreshExistingStatus(), 2500);
  }

  async function executeAllVersionsSave() {
    if (!location.pathname.startsWith("/models/") || !widgetApi) return;
    widgetApi.setSavingState(true, msg("savingExtract"));

    try {
      const modelId = scraper.getModelIdFromUrl();
      const nextExtracted = scraper.extractFromNextData(modelId);
      const apiData = (await scraper.fetchModelDataFromApi(modelId)) || nextExtracted?.modelData;
      const versions = apiData?.modelVersions || [];
      if (versions.length === 0) {
        widgetApi.setSavingState(false);
        widgetApi.setStatus("No model versions found.", true);
        return;
      }

      let done = 0;
      const totalErrors = [];
      for (const ver of versions) {
        const jobId = crypto.randomUUID();
        activeJobId = jobId;
        widgetApi.setStatus(msg("allVersionsProgress", { done: done + 1, total: versions.length, name: ver.name }));
        const payload = await scraper.extractModelPayload(ver);
        const res = await chrome.runtime.sendMessage({
          type: "CIS_START_SAVE",
          jobId,
          payload,
          settingsOverride: { folderPreset: "lora_title_version" }
        });

        if (res?.code === "PICKER_OPENED") {
          widgetApi.setSavingState(false);
          widgetApi.setStatus(msg("pickTitle"));
          activeJobId = null;
          return;
        }
        if (res?.cancelled) {
          widgetApi.setSavingState(false);
          widgetApi.setStatus(msg("savingCancelled", { done, total: versions.length }));
          activeJobId = null;
          return;
        }
        if (!res?.ok) {
          totalErrors.push(`${ver.name}: ${res?.error || "Error"}`);
        } else if (res.result?.errors?.length) {
          totalErrors.push(`${ver.name}: ${res.result.errors.length} media error(s)`);
        }
        done++;
      }

      widgetApi.setSavingState(false);
      activeJobId = null;
      if (totalErrors.length > 0) {
        widgetApi.setStatus(`Completed ${done}/${versions.length} with errors: ${totalErrors.slice(0, 3).join("; ")}`, true);
      } else {
        widgetApi.setStatus(`✅ ${msg("allVersionsDone", { total: done })}`);
      }
      refreshExistingStatus();
    } catch (err) {
      widgetApi.setSavingState(false);
      activeJobId = null;
      widgetApi.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
    }
  }

  async function executeWangpSyncOne(selectedGroup = "") {
    if (!location.pathname.startsWith("/models/") || !widgetApi) return;
    widgetApi.setWangpBusy(true);
    widgetApi.setStatus(msg("widgetWangpSyncing"));
    try {
      const payload = await scraper.extractModelPayload();
      const res = await chrome.runtime.sendMessage({
        type: "CIS_WANGP_SYNC_ONE",
        payload,
        selectedGroup
      });
      if (res?.code === "WANGP_PICKER_OPENED") {
        widgetApi.setStatus(msg("widgetWangpPickTitle"));
        return;
      }
      if (!res?.ok) {
        widgetApi.setStatus(msg("savingError", { error: res?.error || msg("wangpSyncNeedFolder") }), true);
        return;
      }
      const det = Array.isArray(res.syncedDetails) && res.syncedDetails[0];
      const extras = [];
      if (res.diskCategorized > 0) extras.push(`+${res.diskCategorized} disk`);
      if (res.prunedEntries > 0) extras.push(`🧹 -${res.prunedEntries}`);
      if (Array.isArray(res.duplicateDownloads) && res.duplicateDownloads.length > 0) {
        extras.push(msg("wangpDupesWarn", { files: res.duplicateDownloads.slice(0, 2).join(", ") }));
      }
      const extraTail = extras.length > 0 ? ` • ${extras.join(" · ")}` : "";
      if (det) {
        widgetApi.flashSuccessButton((det.groups || []).join(" → ") || "WanGP ✓");
        widgetApi.setStatus(
          `✅ ${msg("widgetWangpOneDone", {
            name: det.displayName,
            groups: (det.groups || []).join(", ") || "All"
          })}${extraTail}`
        );
      } else {
        widgetApi.setStatus(`✅ ${msg("wangpSyncDone", { count: res.updatedCount || 1 })}${extraTail}`);
      }
      setTimeout(() => refreshExistingStatus(), 1800);
    } catch (err) {
      widgetApi.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
    } finally {
      widgetApi.setWangpBusy(false);
    }
  }

  async function executeWangpSyncAll(selectedGroup = "") {
    if (!widgetApi) return;
    widgetApi.setWangpBusy(true);
    widgetApi.setStatus(msg("widgetWangpSyncing"));
    try {
      const res = await chrome.runtime.sendMessage({
        type: "CIS_WANGP_SYNC_ALL",
        selectedGroup
      });
      if (res?.code === "WANGP_PICKER_OPENED") {
        widgetApi.setStatus(msg("widgetWangpPickTitle"));
        return;
      }
      if (!res?.ok) {
        widgetApi.setStatus(msg("savingError", { error: res?.error || msg("wangpSyncNeedFolder") }), true);
        return;
      }
      const extras = [];
      if (res.skippedNotOnDisk > 0) extras.push(`skip:${res.skippedNotOnDisk}`);
      if (res.diskCategorized > 0) extras.push(`+disk:${res.diskCategorized}`);
      let text = `✅ ${msg("wangpSyncDone", { count: res.updatedCount || 0 })}`;
      if (extras.length > 0) text += ` (${extras.join(", ")})`;
      if (Array.isArray(res.duplicateDownloads) && res.duplicateDownloads.length > 0) {
        text += ` • ${msg("wangpDupesWarn", { files: res.duplicateDownloads.slice(0, 2).join(", ") })}`;
      }
      widgetApi.setStatus(text);
      refreshExistingStatus();
    } catch (err) {
      widgetApi.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
    } finally {
      widgetApi.setWangpBusy(false);
    }
  }

  async function executeWangpPrune() {
    if (!widgetApi) return;
    widgetApi.setWangpBusy(true);
    widgetApi.setStatus(msg("widgetWangpSyncing"));
    try {
      const res = await chrome.runtime.sendMessage({ type: "CIS_WANGP_PRUNE" });
      if (res?.code === "WANGP_PICKER_OPENED") {
        widgetApi.setStatus(msg("widgetWangpPickTitle"));
        return;
      }
      if (!res?.ok) {
        widgetApi.setStatus(msg("savingError", { error: res?.error || msg("wangpPruneNeedRoot") }), true);
        return;
      }
      let text =
        res.removedEntries > 0 || res.removedImages > 0
          ? `✅ ${msg("wangpPruneDone", { removed: res.removedEntries, images: res.removedImages })}`
          : `✅ ${msg("wangpPruneNothing")}`;
      if (Array.isArray(res.duplicateDownloads) && res.duplicateDownloads.length > 0) {
        text += ` • ${msg("wangpDupesWarn", { files: res.duplicateDownloads.slice(0, 2).join(", ") })}`;
      }
      widgetApi.setStatus(text);
      refreshExistingStatus();
    } catch (err) {
      widgetApi.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
    } finally {
      widgetApi.setWangpBusy(false);
    }
  }

  function createHostApi(isFloating) {
    return widget.createWidgetHost({
      isFloating,
      settings: currentSettings,
      messages: currentMessages,
      onTogglePin: () => {
        forceFloatingMode = !forceFloatingMode;
        const existing = document.getElementById("cis-shadow-host");
        if (existing) existing.remove();
        widgetApi = null;
        mountOrUpdateWidget();
      },
      onSettingChange: async (patch) => {
        try {
          const res = await chrome.runtime.sendMessage({ type: "CIS_UPDATE_SETTINGS", patch });
          if (res?.ok) {
            currentSettings = res.settings;
            currentMessages = res.messages || currentMessages;
            widgetApi?.syncSettings(currentSettings, currentMessages);
            refreshExistingStatus();
          }
        } catch (err) {
          widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
        }
      },
      onSaveClick: (selectedGroup = "") => {
        if (currentSettings?.quickWangpOnlyMode) {
          return executeWangpSyncOne(selectedGroup || currentSettings?.wangpDefaultGroup || "");
        }
        return executeSave(null);
      },
      onRetryFailedClick: (indices) => executeSave(indices),
      onCancelClick: async () => {
        if (activeJobId) {
          try {
            await chrome.runtime.sendMessage({ type: "CIS_CANCEL_SAVE", jobId: activeJobId });
          } catch (err) {
            widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
          }
        }
      },
      onPreviewClick: async () => {
        try {
          widgetApi.setStatus(msg("loadingPreview"));
          const payload = await scraper.extractModelPayload();
          const derived = await chrome.runtime.sendMessage({ type: "CIS_PREPARE_PREVIEW", payload });
          widgetApi.setStatus("");
          widgetApi.showPreviewDialog(payload, derived);
        } catch (err) {
          widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
        }
      },
      onAllVersionsClick: executeAllVersionsSave,
      onOpenDbClick: () => {
        chrome.runtime.sendMessage({ type: "CIS_OPEN_DATABASE" }).catch((err) => {
          widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
        });
      },
      onPickFolderClick: () => {
        chrome.runtime.sendMessage({ type: "CIS_REQUEST_FOLDER_PICK", autoResume: false }).catch((err) => {
          widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
        });
      },
      onWangpSyncOneClick: (group) => executeWangpSyncOne(group),
      onWangpSyncAllClick: (group) => executeWangpSyncAll(group),
      onWangpPruneClick: () => executeWangpPrune(),
      onWangpPickClick: (scope = "unified") => {
        const msgType = scope === "wangp" || currentSettings?.quickWangpOnlyMode
          ? "CIS_REQUEST_WANGP_PICK"
          : "CIS_REQUEST_FOLDER_PICK";
        chrome.runtime.sendMessage({ type: msgType, autoResume: false }).catch((err) => {
          widgetApi?.setStatus(msg("savingError", { error: formatRuntimeError(err) }), true);
        });
      }
    });
  }

  function mountOrUpdateWidget() {
    if (!location.pathname.startsWith("/models/")) {
      const existing = document.getElementById("cis-shadow-host");
      if (existing) existing.remove();
      widgetApi = null;
      stopModelObserver();
      return;
    }

    const existing = document.getElementById("cis-shadow-host");
    if (existing) {
      if (existing.classList.contains("cis-floating") && !forceFloatingMode) {
        const detailsBlock = scraper.findDetailsBlockContainer();
        const dlCard = scraper.findDownloadCardContainer();
        if (detailsBlock || dlCard) {
          existing.remove();
          widgetApi = null;
        } else {
          return;
        }
      } else {
        return;
      }
    }

    if (!forceFloatingMode) {
      const detailsBlock = scraper.findDetailsBlockContainer();
      if (
        detailsBlock &&
        detailsBlock.parentElement &&
        !["BUTTON", "A", "H1", "H2", "H3", "TR", "TBODY"].includes(detailsBlock.tagName)
      ) {
        widgetApi = createHostApi(false);
        detailsBlock.parentElement.insertBefore(widgetApi.host, detailsBlock);
        lastCheckedUrl = location.href;
        refreshExistingStatus();
        return;
      }

      const dlCard = scraper.findDownloadCardContainer();
      if (dlCard && dlCard.parentElement && !["BUTTON", "A", "H1", "H2", "H3"].includes(dlCard.tagName)) {
        widgetApi = createHostApi(false);
        dlCard.insertAdjacentElement("afterend", widgetApi.host);
        lastCheckedUrl = location.href;
        refreshExistingStatus();
        return;
      }
    }

    if (document.body) {
      widgetApi = createHostApi(true);
      document.body.appendChild(widgetApi.host);
      lastCheckedUrl = location.href;
      refreshExistingStatus();
    }
  }

  function stopModelObserver() {
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
  }

  function ensureModelObserver() {
    if (!location.pathname.startsWith("/models/") || domObserver) return;
    const rootTarget = document.querySelector("main") || document.body || document.documentElement;
    domObserver = new MutationObserver(() => {
      if (!document.getElementById("cis-shadow-host") || location.href !== lastUrl) {
        scheduleInject();
      }
    });
    domObserver.observe(rootTarget, { childList: true, subtree: true });
  }

  function scheduleInject() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      lastCheckedUrl = "";
    }
    clearTimeout(injectTimer);
    injectTimer = setTimeout(() => {
      mountOrUpdateWidget();
      if (location.pathname.startsWith("/models/")) {
        ensureModelObserver();
        if (location.href !== lastCheckedUrl && document.getElementById("cis-shadow-host")) {
          lastCheckedUrl = location.href;
          refreshExistingStatus();
        }
      }
    }, 250);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target === "offscreen" || message.target === "ui") return;

    if (message.type === "CIS_TRIGGER_SAVE_FROM_POPUP") {
      executeSave(null, message.jobId || null).then(sendResponse);
      return true;
    }

    if (message.type === "CIS_GET_ACTIVE_MODEL") {
      if (!location.pathname.startsWith("/models/")) {
        sendResponse({ ok: false, error: "Not on a model page" });
        return false;
      }
      scraper
        .getQuickModelMetaForCheck()
        .then((meta) => sendResponse({ ok: Boolean(meta), meta }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === "CIS_SAVE_PROGRESS" && message.jobId === activeJobId) {
      widgetApi?.updateProgress(message.progress);
      return false;
    }

    if (message.type === "CIS_SAVE_DONE" && message.jobId === activeJobId) {
      handleSaveCompletion(message);
      return false;
    }

    if (message.type === "CIS_FS_HANDLE_UPDATED" || message.type === "CIS_WANGP_HANDLE_UPDATED") {
      refreshExistingStatus();
      return false;
    }

    if (message.type === "CIS_TRIGGER_WANGP_ACTION") {
      const grp = currentSettings?.wangpDefaultGroup || "";
      if (message.action === "sync_one") executeWangpSyncOne(grp);
      else if (message.action === "sync_all") executeWangpSyncAll(grp);
      else if (message.action === "prune") executeWangpPrune();
      return false;
    }

    if (message.type === "CIS_AUTO_SAVE_ON_DOWNLOAD") {
      if (!location.pathname.startsWith("/models/") || activeJobId) return false;
      if (!widgetApi) mountOrUpdateWidget();
      widgetApi?.setStatus(`⚡ ${msg("autoDownloadTriggered")}`);
      const grp = currentSettings?.wangpDefaultGroup || "";
      if (currentSettings?.quickWangpOnlyMode) {
        executeWangpSyncOne(grp);
      } else {
        executeSave(null);
      }
      return false;
    }
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "local" && changes.cisSettings?.newValue) {
      const res = await chrome.runtime.sendMessage({ type: "CIS_GET_BOOTSTRAP_STATE" }).catch(() => null);
      if (res?.ok) {
        currentSettings = res.settings;
        currentMessages = res.messages;
        widgetApi?.syncSettings(currentSettings, currentMessages);
        refreshExistingStatus();
      }
    }
  });

  if (globalThis.navigation?.addEventListener) {
    globalThis.navigation.addEventListener("navigatesuccess", scheduleInject);
  }
  window.addEventListener("popstate", scheduleInject);

  (async () => {
    try {
      const boot = await chrome.runtime.sendMessage({ type: "CIS_GET_BOOTSTRAP_STATE" });
      if (boot?.ok) {
        currentSettings = boot.settings;
        currentMessages = boot.messages || {};
      }
    } catch (e) {}
    mountOrUpdateWidget();
    if (location.pathname.startsWith("/models/")) {
      ensureModelObserver();
    }
  })();
})();
