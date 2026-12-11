import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyWangpGroups,
  dedupTriggerWords,
  extractStrengthForOrganizer,
  inferWangpModelKey,
  mergePayloadIntoOrganizerData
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
