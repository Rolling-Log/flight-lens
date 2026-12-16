import assert from "node:assert/strict";
import test from "node:test";
import { resolveApiBase } from "../src/api-base.js";

test("uses the separately hosted API during local development", () => {
  assert.equal(resolveApiBase(undefined, "localhost"), "http://127.0.0.1:4000");
  assert.equal(resolveApiBase(undefined, "127.0.0.1"), "http://127.0.0.1:4000");
});

test("requires the Render API URL for public deployments", () => {
  assert.throws(
    () => resolveApiBase(undefined, "v1-candidate.example.netlify.app"),
    /Render API/,
  );
});

test("honors an explicit API base without creating a double slash", () => {
  assert.equal(
    resolveApiBase("https://api.example.test/", "app.example.test"),
    "https://api.example.test",
  );
});

test("the deployed site and its previews share the same-origin backend proxy", () => {
  assert.equal(resolveApiBase(undefined,"flightlens.cn"),"/api/backend");
  assert.equal(resolveApiBase("https://flight-lens-api.onrender.com","deploy-preview-7--flight-lens-staging.netlify.app"),"/api/backend");
});
