import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyWangpGroups,
  dedupTriggerWords,
  extractStrengthForOrganizer,
  inferWangpModelKey,
  isDuplicateDownloadFilename,
  isValidSyncPayload,
  mergePayloadIntoOrganizerData,
  pruneOrganizerOrphansData
} from "../src/storage/wangpSync.js";

test("inferWangpModelKey maps common base models accurately", () => {
  assert.equal(inferWangpModelKey("MiniMax H3"), "minimax_h3");
  assert.equal(inferWangpModelKey("Krea 2"), "krea2");
  assert.equal(inferWangpModelKey("Wan Video 2.2 I2V"), "wan_i2v");
  assert.equal(inferWangpModelKey("LTX-2"), "ltx2");
  assert.equal(inferWangpModelKey("MiniMax H3", "krea2"), "krea2");
});

test("dedupTriggerWords removes case-insensitive duplicates cleanly", () => {
  assert.equal(
    dedupTriggerWords(["2d anime style, rezero style", "2D ANIME STYLE, REZERO STYLE"]),
    "2d anime style, rezero style"
  );
  assert.equal(dedupTriggerWords(["her hips grinding"]), "her hips grinding");
});

test("classifyWangpGroups includes parent group for position subgroups", () => {
  const g1 = classifyWangpGroups("SEX_POSITIONS/cowgirl-behind.safetensors", "Cowgirl - Behind", "");
  assert.ok(g1.includes("Positions"));
  assert.ok(g1.includes("Cowgirl"));

  const g2 = classifyWangpGroups("MOTION/H3_Motion_BoosterV2.safetensors", "H3 Motion Booster V2", "");
  assert.deepEqual(g2, ["Motion & Physics"]);
});

test("classifyWangpGroups avoids parent-folder bleed and keeps specific LoRAs out of Base & Unlock", () => {
  assert.deepEqual(
    classifyWangpGroups("VTX H3 V3 BIS.safetensors", "Flaccid VTX - Flaccid Uncut Penis [MiniMax H3]", ""),
    ["Anatomy & Details"]
  );
  assert.deepEqual(
    classifyWangpGroups("NSFW/MMH3_AllInOne-000004.comfy.safetensors", "Deepthroat/Face Fuck- Wan2.2 / Minimax H3 I2V", ""),
    ["Oral & Cumshots"]
  );
  assert.deepEqual(
    classifyWangpGroups("FELLATIO/detailed_penis_H3_v1.safetensors", "Detailed Penis - H3", ""),
    ["Anatomy & Details"]
  );
  assert.deepEqual(
    classifyWangpGroups("FINGERING+HANDJOB+pussy/HMPussyV2.safetensors", "HMPussy - Pussy/Anus LoRA for MiniMax H3", ""),
    ["Anatomy & Details"]
  );
  assert.deepEqual(
    classifyWangpGroups("FINGERING+HANDJOB+pussy/MM-H3 - Fingering v4.safetensors", "Fingering", ""),
    ["Foreplay & Solo"]
  );
  assert.deepEqual(
    classifyWangpGroups("NSFW/DecensoreH3_000002500.safetensors", "DecensoreH3", ""),
    ["Base & Unlock"]
  );
});

test("mergePayloadIntoOrganizerData updates existing subfolder entry in place and preserves usage_count", () => {
  const existing = {
    groups: [],
    loras: {
      "MOTION/Hip-Grinding-H3_v1.safetensors": {
        groups: [],
        display_name: "",
        trigger_words: "",
        default_strength: "0.75",
        info: "",
        url: "",
        usage_count: 14,
        preview_images: []
      }
    },
    lora_order: {},
    last_group: "All"
  };

  const payload = {
    modelId: "3060078",
    versionId: 3482336,
    title: "Hip Grinding - H3",
    versionName: "v1.0",
    fileName: "Hip-Grinding-H3_v1.safetensors",
    baseModel: "MiniMax H3",
    triggerWords: ["her hips grinding"],
    descriptionText: "Real hip grinding motion.",
    usageTips: "Strength: 1.0",
    pageUrl: "https://civitai.red/models/3060078?modelVersionId=3482336"
  };

  const res = mergePayloadIntoOrganizerData(existing, payload, {
    previewFilename: "Hip-Grinding-H3_v1_01.jpg"
  });

  assert.equal(res.targetKey, "MOTION/Hip-Grinding-H3_v1.safetensors");
  assert.equal(res.entry.display_name, "Hip Grinding - H3");
  assert.equal(res.entry.trigger_words, "her hips grinding");
  assert.equal(res.entry.default_strength, "0.75"); // preserved user custom strength
  assert.equal(res.entry.usage_count, 14);
  assert.equal(res.entry.info, "Real hip grinding motion.");
  assert.deepEqual(res.entry.preview_images, ["Hip-Grinding-H3_v1_01.jpg"]);
  assert.ok(res.entry.groups.includes("Motion & Physics"));
});

test("extractStrengthForOrganizer extracts recommended strength from usageTips or description", () => {
  assert.equal(extractStrengthForOrganizer({ usageTips: "Strength: 0.8" }), "0.8");
  assert.equal(extractStrengthForOrganizer({ descriptionText: "Recommended weight: 0.6-0.8 works best" }), "0.7");
});

test("mergePayloadIntoOrganizerData migrates bare filename entry when LoRA is found in a subfolder", () => {
  const existing = {
    groups: [],
    loras: {
      "prone-bone-split-101-h3-.safetensors": {
        groups: ["Positions", "Doggy & Prone"],
        display_name: "Prone Bone Split",
        trigger_words: "prone bone",
        default_strength: "0.9",
        info: "Old info",
        url: "https://civitai.red/models/123",
        usage_count: 5,
        preview_images: ["prone-bone-split-101-h3-_01.jpg"]
      }
    },
    lora_order: {},
    last_group: "All"
  };

  const res = mergePayloadIntoOrganizerData(
    existing,
    {
      title: "Prone Bone Split",
      fileName: "prone-bone-split-101-h3-.safetensors",
      baseModel: "MiniMax H3",
      triggerWords: ["prone bone"],
      descriptionText: "Updated info"
    },
    { resolvedRelPath: "SEX_POSITIONS/prone-bone-split-101-h3-.safetensors" }
  );

  assert.equal(res.targetKey, "SEX_POSITIONS/prone-bone-split-101-h3-.safetensors");
  assert.equal(res.data.loras["prone-bone-split-101-h3-.safetensors"], undefined);
  assert.equal(res.entry.usage_count, 5);
  assert.equal(res.entry.default_strength, "0.9");
  assert.deepEqual(res.entry.preview_images, ["prone-bone-split-101-h3-_01.jpg"]);
});

test("isValidSyncPayload rejects empty/broken payloads that would create LoRA.safetensors", () => {
  assert.equal(isValidSyncPayload({ title: "", fileName: "", url: "https://civitai.red/models/3071884" }), false);
  assert.equal(isValidSyncPayload({ title: "Side Missionary", fileName: "" }), true);
  assert.equal(isValidSyncPayload({ title: "", fileName: "side-missionary.safetensors" }), true);
});

test("isDuplicateDownloadFilename detects Chrome (1) duplicate downloads accurately", () => {
  const bases = new Set([
    "reverse-cowgirl-front-mh3-e61-az420.safetensors",
    "reverse-cowgirl-front-mh3-e61-az420 (1).safetensors"
  ]);
  assert.equal(isDuplicateDownloadFilename("reverse-cowgirl-front-mh3-e61-az420 (1).safetensors", bases), true);
  assert.equal(isDuplicateDownloadFilename("reverse-cowgirl-front-mh3-e61-az420.safetensors", bases), false);
  assert.equal(isDuplicateDownloadFilename("unique-lora (1).safetensors", new Set(["unique-lora (1).safetensors"])), false);
});

test("classifyWangpGroups classifies balls sucking and movement speed sliders directly", () => {
  assert.deepEqual(
    classifyWangpGroups("licking-and-sucking-balls-h3-101.safetensors", "licking & sucking balls H3 101", ""),
    ["Oral & Cumshots"]
  );
  assert.deepEqual(
    classifyWangpGroups("Minimax H3 - Movement Speed Slider v1 - Motion Speed.safetensors", "", ""),
    ["Motion & Physics"]
  );
});

test("pruneOrganizerOrphansData removes only entries missing from disk and protects in-progress downloads", () => {
  const org = {
    groups: [],
    loras: {
      "live.safetensors": { groups: ["Motion & Physics"] },
      "downloading-now.safetensors": { groups: ["Positions", "Cowgirl"] },
      "just-synced.safetensors": { groups: ["Oral & Cumshots"] },
      "LoRA.safetensors": { groups: ["Dance & Misc"] },
      "NSFW/deleted.safetensors": { groups: ["Anime & Styles"] }
    },
    lora_order: {},
    last_group: "All"
  };
  const { data, removedKeys } = pruneOrganizerOrphansData(org, new Set(["live.safetensors"]), {
    protectedKeys: new Set(["just-synced.safetensors"]),
    protectedBasenames: new Set(["downloading-now.safetensors"])
  });
  assert.deepEqual(removedKeys.sort(), ["LoRA.safetensors", "NSFW/deleted.safetensors"]);
  assert.deepEqual(Object.keys(data.loras).sort(), [
    "downloading-now.safetensors",
    "just-synced.safetensors",
    "live.safetensors"
  ]);
});
