import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = fs.readFileSync(new URL("../inquiry.js", import.meta.url), "utf8");

function setup({ fetchReply = async () => ({ ok: true, json: async () => ({ success: "true" }) }), valid = true, honey = "", search = "" } = {}) {
  const status = { textContent: "" };
  const button = { disabled: false };
  const select = { value: "" };
  let resets = 0, calls = 0, submit;
  const form = {
    action: "https://example.test/inquiry",
    reportValidity: () => valid,
    reset: () => { resets += 1; },
    querySelector: selector => ({
      'button[type="submit"]': button,
      '[name="_honey"]': { value: honey },
      "#client-service": select,
    })[selector],
    addEventListener: (name, fn) => { assert.equal(name, "submit"); submit = fn; },
  };
  runInNewContext(source, {
    document: { getElementById: id => id === "inquiry-form" ? form : status },
    window: { location: { search } }, URLSearchParams,
    FormData: class { constructor(input) { assert.equal(input, form); } },
    fetch: async (url, options) => {
      calls += 1;
      assert.equal(url, form.action);
      assert.equal(options.method, "POST");
      return fetchReply();
    },
  });
  return { status, button, select, submit: () => submit({ preventDefault() {} }), get resets() { return resets; }, get calls() { return calls; } };
}

for (const success of [true, "true"]) {
  test("explicit provider acknowledgment " + JSON.stringify(success), async () => {
    const s = setup({ fetchReply: async () => ({ ok: true, json: async () => ({ success }) }) });
    await s.submit();
    assert.equal(s.calls, 1);
    assert.equal(s.resets, 1);
    assert.match(s.status.textContent, /Your inquiry was submitted/);
    assert.equal(s.button.disabled, false);
  });
}
for (const payload of [{}, { success: false }, { success: "false" }, { success: 1 }, null]) {
  test("ambiguous or rejected acknowledgment retains the inquiry: " + JSON.stringify(payload), async () => {
    const s = setup({ fetchReply: async () => ({ ok: true, json: async () => payload }) });
    await s.submit();
    assert.equal(s.resets, 0);
    assert.match(s.status.textContent, /couldn't confirm delivery/);
    assert.equal(s.button.disabled, false);
  });
}
test("HTTP failure never reports success", async () => {
  const s = setup({ fetchReply: async () => ({ ok: false, json: async () => ({ success: true }) }) });
  await s.submit();
  assert.equal(s.resets, 0);
  assert.match(s.status.textContent, /couldn't confirm delivery/);
});
test("invalid JSON and network failures keep form data and allow manual retry", async () => {
  for (const fetchReply of [
    async () => ({ ok: true, json: async () => { throw new Error("Invalid JSON"); } }),
    async () => { throw new Error("Network unavailable"); }
  ]) {
    const s = setup({ fetchReply });
    await s.submit();
    assert.equal(s.resets, 0);
    assert.equal(s.button.disabled, false);
    assert.match(s.status.textContent, /couldn't confirm delivery/);
  }
});
test("one in-flight submission, even if submit fires twice", async () => {
  let resolve;
  const s = setup({ fetchReply: () => new Promise(r => { resolve = r; }) });
  const first = s.submit();
  assert.equal(s.button.disabled, true);
  await s.submit();
  assert.equal(s.calls, 1);
  resolve({ ok: true, json: async () => ({ success: true }) });
  await first;
  assert.equal(s.resets, 1);
  assert.equal(s.button.disabled, false);
});
test("invalid and honeypot forms do not send", async () => {
  for (const args of [{ valid: false }, { honey: "bot" }]) {
    const s = setup(args);
    await s.submit();
    assert.equal(s.calls, 0);
  }
});
test("production inquiry service selection stays intact", () => {
  const s = setup({ search: "?service=video" });
  assert.equal(s.select.value, "Commercial or product video production — custom");
});
