import assert from "node:assert/strict";
import test from "node:test";

import { allBrands } from "./formulary.data";
import { parsePrescription, resolveTimingGrid } from "./parser";
import { foldScript } from "./transliterate";

const formulary = allBrands();

test("resolves each M-A-N slot in English, Hindi, and Marathi", () => {
  const examples: [string, [number, number, number]][] = [
    ["morning", [1, 0, 0]],
    ["afternoon", [0, 1, 0]],
    ["night", [0, 0, 1]],
    ["सुबह", [1, 0, 0]],
    ["दोपहर", [0, 1, 0]],
    ["रात", [0, 0, 1]],
    ["सकाळी", [1, 0, 0]],
    ["दुपारी", [0, 1, 0]],
    ["रात्री", [0, 0, 1]],
    ["morning, afternoon and night", [1, 1, 1]],
    ["सुबह दोपहर और रात", [1, 1, 1]],
    ["सकाळी, दुपारी आणि रात्री", [1, 1, 1]],
  ];

  for (const [phrase, expected] of examples) {
    assert.deepEqual(resolveTimingGrid(phrase), expected, phrase);
  }
  assert.equal(foldScript("और"), "aur");
});

test("extracts three medicines with their own times from English dictation", () => {
  const result = parsePrescription(
    "Dolo 650 in the morning, Pan-D in the afternoon, and Dolo 500 at night",
    formulary,
  );

  assert.equal(result.medicines.length, 3);
  assert.deepEqual(
    result.medicines.map((medicine) => medicine.timing_grid),
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  );
});

test("keeps timings separate when medicine names share a clause", () => {
  const result = parsePrescription(
    "Dolo 650 morning Pan-D afternoon Dolo 500 night",
    formulary,
  );

  assert.equal(result.medicines.length, 3);
  assert.deepEqual(
    result.medicines.map((medicine) => medicine.timing_grid),
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  );
});

test("extracts multiple Devanagari medicine names and timings", () => {
  const transcripts = [
    "डोलो 650 सुबह, पैन-डी दोपहर और डोलो 500 रात",
    "डोलो 650 सकाळी, पैन-डी दुपारी आणि डोलो 500 रात्री",
  ];

  for (const transcript of transcripts) {
    const result = parsePrescription(transcript, formulary);
    assert.equal(result.medicines.length, 3, transcript);
    assert.deepEqual(
      result.medicines.map((medicine) => medicine.brand_name),
      ["डोलो 650", "पैन-डी", "डोलो 500"],
      transcript,
    );
    assert.deepEqual(
      result.medicines.map((medicine) => medicine.timing_grid),
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      transcript,
    );
  }
});
