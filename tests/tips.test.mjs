import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {commanderTips} from "../scripts/commander-tips.js";

const read = async file => JSON.parse(await readFile(new URL(`../lang/${file}.json`, import.meta.url), "utf8"));
const source = await readFile(new URL("../scripts/sfc.js", import.meta.url), "utf8");
const tips = commanderTips({canUpload: () => true});

test("every tip has an English and a German text of at most 140 characters", async () => {
  assert.ok(tips.length >= 3);
  for ( const lang of [await read("en"), await read("de")] ) {
    for ( const tip of tips ) {
      assert.equal(typeof lang[tip.text], "string", tip.text);
      assert.ok(lang[tip.text].length <= 140, `${tip.text} has ${lang[tip.text].length} characters`);
      assert.ok(!/;| - | – | — /.test(lang[tip.text]), tip.text);
    }
    assert.equal(typeof lang["SFC.Sample.Tips"], "string");
  }
});

test("every tip key is a counted feature of the usage registration", () => {
  const features = source.match(/features: \[([^\]]*)\]/)[1];
  for ( const tip of tips ) assert.ok(features.includes(`"${tip.key}"`), tip.key);
  assert.equal(new Set(tips.map(tip => tip.key)).size, tips.length);
});

test("upload tips stay away without the right to upload", () => {
  const none = commanderTips({canUpload: () => false});
  for ( const key of ["folderUploaded", "webpOnUpload"] ) assert.equal(none.find(tip => tip.key === key).available(), false);
  assert.equal(none.find(tip => tip.key === "gridView").available, undefined);
});
