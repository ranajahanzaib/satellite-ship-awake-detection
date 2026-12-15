import test from "node:test";
import assert from "node:assert/strict";
import { defaultWorkspace, pages, readWorkspace, workspaceSearch } from "../src/app/workspace-state.ts";

test("default state has a clean URL", () => {
  assert.equal(workspaceSearch(defaultWorkspace), "");
  assert.deepEqual(readWorkspace(""), defaultWorkspace);
});

test("shared workspace state round trips", () => {
  const state = {
    page: "SAR Workstation", scene: "chips/a & b.tif", zoom: 175, contrast: 0,
    pan: { x: -32, y: 47 }, layers: { wakes: false, hulls: false, references: true },
  };
  assert.deepEqual(readWorkspace(workspaceSearch(state)), state);
});

test("all navigation destinations round trip", () => {
  for (const page of pages) {
    assert.equal(readWorkspace(workspaceSearch({ ...defaultWorkspace, page })).page, page);
  }
});

test("invalid values fall back or clamp and empty layers remain empty", () => {
  const state = readWorkspace("?view=unknown&zoom=999&contrast=NaN&x=-99999&y=Infinity&layers=");
  assert.equal(state.page, "Overview");
  assert.equal(state.zoom, 300);
  assert.equal(state.contrast, 58);
  assert.deepEqual(state.pan, { x: -10000, y: 0 });
  assert.deepEqual(state.layers, { wakes: false, hulls: false, references: false });
  assert.equal(readWorkspace("?zoom=0&contrast=101").zoom, 25);
  assert.equal(readWorkspace("?zoom=0&contrast=101").contrast, 100);
});
