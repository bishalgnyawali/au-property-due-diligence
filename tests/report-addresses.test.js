const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scriptFiles = [
  "report-nsw.js",
  "report-vic.js",
  "report-qld.js",
  "report-wa.js",
  "report-sa.js",
  "report-tas.js",
  "report-act.js",
  "report-nt.js",
  "report.js"
];

function createReportContext() {
  const elements = new Map();
  const createElement = () => ({
    append() {},
    addEventListener() {},
    querySelector() { return this; },
    querySelectorAll() { return []; },
    textContent: "",
    value: "",
    disabled: false,
    dataset: {},
    cells: []
  });
  const context = vm.createContext({
    document: {
      querySelector(selector) {
        if (!elements.has(selector)) elements.set(selector, createElement());
        return elements.get(selector);
      },
      createElement
    },
    URL,
    URLSearchParams,
    fetch() {
      throw new Error("Network access is not available in address parser tests.");
    }
  });

  for (const file of scriptFiles) {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    vm.runInContext(source, context, { filename: file });
  }
  return context;
}

const addressCases = [
  ["NSW", "12 Pitt Street, Sydney, NSW 2000"],
  ["VIC", "10 Collins Street, Melbourne, VIC 3000"],
  ["QLD", "40 Dales Way, Coomera, QLD 4209"],
  ["WA", "# 4/7 Hartley Street, Perth, WA 6000"],
  ["SA", "12 King William Street, Adelaide, SA 5000"],
  ["TAS", "10 Davey Street, Hobart, TAS 7000"],
  ["ACT", "6/23 Pigdon Place, Belconnen, ACT 2617"],
  ["NT", "10 Smith Street, Darwin, NT 0800"]
];

for (const [state, address] of addressCases) {
  test(`${state} address parses for its jurisdiction`, () => {
    const context = createReportContext();
    const parsed = context.parseJurisdictionAddress(state, address);
    assert.ok(parsed, `${state} address should parse`);
    assert.ok(parsed.number, "house number should be present");
    assert.ok(parsed.locality, "locality should be present");
    assert.equal(typeof context[`runLive${state}Checks`], "function", `${state} live handler should load`);
  });
}

test("full jurisdiction names are accepted for every state and territory", () => {
  const context = createReportContext();
  const fullNameCases = [
    ["NSW", "12 Pitt Street, Sydney, New South Wales 2000"],
    ["VIC", "10 Collins Street, Melbourne, Victoria 3000"],
    ["QLD", "40 Dales Way, Coomera, Queensland 4209"],
    ["WA", "7 Hartley Street, Perth, Western Australia 6000"],
    ["SA", "12 King William Street, Adelaide, South Australia 5000"],
    ["TAS", "10 Davey Street, Hobart, Tasmania 7000"],
    ["ACT", "23 Pigdon Place, Belconnen, Australian Capital Territory 2617"],
    ["NT", "10 Smith Street, Darwin, Northern Territory 0800"]
  ];
  for (const [state, address] of fullNameCases) {
    assert.ok(context.parseJurisdictionAddress(state, address), `${state} full name should parse`);
  }
});

test("unit addresses retain their unit and parcel identifiers", () => {
  const context = createReportContext();
  const waAddress = context.parseJurisdictionAddress("WA", "# 4/7 Hartley Street, Perth, WA 6000");
  const actAddress = context.parseJurisdictionAddress("ACT", "6/23 Pigdon Place, Belconnen, ACT 2617");
  assert.equal(waAddress.unitNumber, "4");
  assert.equal(actAddress.unitNumber, "6");
  assert.equal(actAddress.number, "23");
});

test("address parsing rejects a jurisdiction mismatch and unknown state", () => {
  const context = createReportContext();
  assert.equal(context.parseJurisdictionAddress("NSW", "10 Collins Street, Melbourne, VIC 3000"), null);
  assert.equal(context.parseJurisdictionAddress("OTHER", "10 Collins Street, Melbourne, VIC 3000"), null);
});

test("malformed addresses do not produce a jurisdiction match", () => {
  const context = createReportContext();
  for (const [state] of addressCases) {
    assert.equal(context.parseJurisdictionAddress(state, "not an address"), null, state);
  }
});
