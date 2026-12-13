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

function createReportContext(fetchImplementation) {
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
    fetch: fetchImplementation || function() {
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

test("VIC property query uppercases locality names for VicPlan matching", () => {
  const context = createReportContext();
  const parsed = context.parseJurisdictionAddress("VIC", "18 Gibson Street, Broadmeadows, VIC 3047");
  const where = context.buildVicPropertyWhere(parsed);
  assert.match(where, /ADD_LOCALITY_NAME = 'BROADMEADOWS'/);
});

test("NSW property check queries exact address intersections", async () => {
  const context = createReportContext(async (url) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.endsWith("/address")) {
      return {
        ok: true,
        async json() {
          return [{ address: "10 MASSEY STREET ORAN PARK 2570", propId: 4485449 }];
        }
      };
    }
    if (parsedUrl.pathname.endsWith("/boundary")) {
      return { ok: true, async json() { return [{ geometry: { rings: [[]] } }]; } };
    }
    if (parsedUrl.pathname.endsWith("/layerintersect") && parsedUrl.searchParams.get("layers") === "sepp") {
      return {
        ok: true,
        async json() {
          return [{ layerName: "Airport Noise", results: [{ title: "Airport Noise Map" }] }];
        }
      };
    }
    if (parsedUrl.pathname.endsWith("/layerintersect")) {
      return {
        ok: true,
        async json() {
          return [
            { layerName: "Land Zoning Map", results: [{ title: "R1: General Residential" }] },
            { layerName: "Lot Size Map", results: [{ title: "125 m2" }] },
            { layerName: "Height of Buildings Map", results: [{ title: "16 m" }] },
            { layerName: "Heritage", results: [{ title: "Heritage item" }] }
          ];
        }
      };
    }
    if (parsedUrl.pathname.includes("/Electricity_Infrastructure/MapServer/2/query")) {
      return { ok: true, async json() { return { features: [{ attributes: { VOLTAGE: "330 kV" } }] }; } };
    }
    if (parsedUrl.pathname.includes("/Electricity_Infrastructure/MapServer/0/query")) {
      return { ok: true, async json() { return { features: [] }; } };
    }
    if (parsedUrl.pathname.endsWith("/dcp")) {
      return { ok: true, async json() { return [{ lgaName: "CAMDEN" }]; } };
    }
    throw new Error(`Unexpected NSW request: ${parsedUrl.pathname}`);
  });

  await context.runLiveNSWChecks({
    state: "NSW",
    address: "10 Massey Street, Oran Park, NSW 2570"
  });

  assert.match(context.document.querySelector("#live-check-title").textContent, /NSW property matched/);
  assert.match(context.document.querySelector("#live-check-detail").textContent, /CAMDEN LGA/);
  assert.match(context.document.querySelector("#live-check-detail").textContent, /R1: General Residential/);
  assert.match(context.document.querySelector("#live-check-detail").textContent, /Airport Noise Map/);
  assert.match(context.document.querySelector("#live-check-detail").textContent, /1 mapped power line feature/);
});

test("VIC parcel query spatially matches the property geometry", async () => {
  const propertyGeometry = { rings: [[[144.9, -37.6], [144.91, -37.6], [144.91, -37.61], [144.9, -37.6]]] };
  let parcelQuery;
  const context = createReportContext(async (url) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.includes("/PORTAL_PropertyAndParcel/MapServer/0/query")) {
      return {
        ok: true,
        async json() {
          return {
            features: [{
              attributes: {
                PROP_PFI: "206040833",
                ADD_EZI_ADDRESS: "18 GIBSON STREET BROADMEADOWS 3047",
                ADD_HOUSE_NUMBER_1: 18,
                ADD_HOUSE_SUFFIX_1: null,
                ADD_ROAD_NAME: "GIBSON",
                ADD_ROAD_TYPE: "STREET",
                ADD_LOCALITY_NAME: "BROADMEADOWS",
                ADD_STATE: "VIC",
                ADD_POSTCODE: "3047"
              },
              geometry: propertyGeometry
            }]
          };
        }
      };
    }
    if (parsedUrl.pathname.includes("/PORTAL_PropertyAndParcel/MapServer/1/query")) {
      parcelQuery = parsedUrl.searchParams;
      return { ok: true, async json() { return { features: [] }; } };
    }
    return { ok: true, async json() { return { features: [] }; } };
  });

  await context.runLiveVICChecks({
    state: "VIC",
    address: "18 Gibson Street, Broadmeadows, VIC 3047"
  });

  assert.equal(parcelQuery.get("where"), "1=1");
  assert.equal(parcelQuery.get("spatialRel"), "esriSpatialRelContains");
  assert.deepEqual(JSON.parse(parcelQuery.get("geometry")), propertyGeometry);
  assert.match(context.document.querySelector("#live-check-detail").textContent, /0 spatially matching parcel geometries/);
});

test("VIC parcel check includes airport, electricity and development screening", async () => {
  const parcelGeometry = { rings: [[[144.9, -37.6], [144.91, -37.6], [144.91, -37.61], [144.9, -37.6]]] };
  const context = createReportContext(async (url) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.includes("/PORTAL_PropertyAndParcel/MapServer/0/query")) {
      return {
        ok: true,
        async json() {
          return {
            features: [{
              attributes: {
                PROP_PFI: "206040833",
                ADD_EZI_ADDRESS: "18 GIBSON STREET BROADMEADOWS 3047",
                ADD_HOUSE_NUMBER_1: 18,
                ADD_HOUSE_SUFFIX_1: null,
                ADD_ROAD_NAME: "GIBSON",
                ADD_ROAD_TYPE: "STREET",
                ADD_LOCALITY_NAME: "BROADMEADOWS",
                ADD_STATE: "VIC",
                ADD_POSTCODE: "3047"
              },
              geometry: parcelGeometry
            }]
          };
        }
      };
    }
    if (parsedUrl.pathname.includes("/PORTAL_PropertyAndParcel/MapServer/1/query")) {
      return {
        ok: true,
        async json() {
          return { features: [{ attributes: { PARCEL_PFI: "1", PARCEL_SPI: "1\\PS123", PARCEL_PLAN_NUMBER: "PS123", PARCEL_LOT_NUMBER: "1" }, geometry: parcelGeometry }] };
        }
      };
    }
    if (parsedUrl.pathname.includes("/PORTAL_PlanningSchemeZones/MapServer/0/query")) {
      return { ok: true, async json() { return { features: [{ attributes: { ZONE_CODE: "GRZ1", ZONE_DESCRIPTION: "General Residential Zone 1" } }] }; } };
    }
    if (parsedUrl.pathname.includes("/PORTAL_PlanningSchemeOverlays/MapServer/0/query")) {
      return {
        ok: true,
        async json() {
          return { features: [
            { attributes: { ZONE_CODE: "AEO", ZONE_DESCRIPTION: "Airport Environs Overlay" } },
            { attributes: { ZONE_CODE: "DDO", ZONE_DESCRIPTION: "Design and Development Overlay" } }
          ] };
        }
      };
    }
    if (parsedUrl.pathname.includes("/Melbourne_Airport_Master_Plan_2022_VicPlan/MapServer/11/query")) {
      return { ok: true, async json() { return { features: [{ attributes: { ANEF: 25 } }] }; } };
    }
    if (parsedUrl.pathname.includes("/Electricity_Infrastructure/MapServer/2/query")) {
      return { ok: true, async json() { return { features: [{ attributes: { VOLTAGE: "220 kV" } }] }; } };
    }
    return { ok: true, async json() { return { features: [] }; } };
  });

  await context.runLiveVICChecks({
    state: "VIC",
    address: "18 Gibson Street, Broadmeadows, VIC 3047"
  });

  const detail = context.document.querySelector("#live-check-detail").textContent;
  assert.match(context.document.querySelector("#live-check-title").textContent, /VIC property and parcel matched/, detail);
  assert.match(detail, /Airport Environs Overlay/);
  assert.match(detail, /Melbourne Airport ANEF 25/);
  assert.match(detail, /Geoscience Australia power lines/);
  assert.match(detail, /Design and Development Overlay/);
});

test("national electricity screen checks both layers and retains service errors", async () => {
  const requests = [];
  const context = createReportContext(async (url) => {
    const parsedUrl = new URL(url);
    requests.push(parsedUrl);
    if (parsedUrl.pathname.endsWith("/0/query")) {
      return { ok: true, async json() { return { features: [] }; } };
    }
    return {
      ok: true,
      async json() { return { error: { code: 400, message: "Invalid geometry" } }; }
    };
  });
  const geometry = {
    x: 150.75,
    y: -33.99,
    spatialReference: { wkid: 4326 }
  };

  const results = await context.queryNationalElectricityAssets(geometry, 4326, 500);

  assert.equal(results.length, 2);
  assert.equal(results[0].features.length, 0);
  assert.match(results[1].error, /Invalid geometry/);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.searchParams.get("geometryType"), "esriGeometryPoint");
    assert.equal(request.searchParams.get("inSR"), "4326");
    assert.equal(request.searchParams.get("distance"), "500");
    assert.equal(request.searchParams.get("units"), "esriSRUnit_Meter");
  }
});

test("national electricity screen posts large parcel geometries", async () => {
  const requests = [];
  const context = createReportContext(async (url, options) => {
    requests.push({ url: new URL(url), options });
    return { ok: true, async json() { return { features: [] }; } };
  });
  const geometry = {
    rings: [Array.from({ length: 400 }, (_, index) => [index / 100, index / 200])],
    spatialReference: { wkid: 7855 }
  };

  await context.queryNationalElectricityAssets(geometry, 7855);

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.options.method, "POST");
    const body = new URLSearchParams(request.options.body);
    assert.equal(body.get("geometry"), JSON.stringify(geometry));
    assert.equal(body.get("inSR"), "7855");
  }
});

test("Queensland spatial queries post large geometries and retain airport distance", async () => {
  let request;
  const context = createReportContext(async (url, options) => {
    request = { url: new URL(url), options };
    return { ok: true, async json() { return { features: [] }; } };
  });
  const geometry = {
    rings: [Array.from({ length: 400 }, (_, index) => [index / 100, index / 200])],
    spatialReference: { wkid: 4326 }
  };

  await context.queryQldArcgisLayer("https://example.test/MapServer/19", geometry, "Airports", false, 5000);

  assert.equal(request.options.method, "POST");
  const body = new URLSearchParams(request.options.body);
  assert.equal(body.get("geometry"), JSON.stringify(geometry));
  assert.equal(body.get("distance"), "5000");
  assert.equal(body.get("units"), "esriSRUnit_Meter");
});

test("matrix status tones distinguish findings, data gaps and no-hit verification", () => {
  const context = createReportContext();
  const statusElement = { dataset: {}, textContent: "" };

  context.setMatrixStatus(statusElement, "FLAG — MAPPED FLOOD EXTENT");
  assert.equal(statusElement.dataset.tone, "detected");
  context.setMatrixStatus(statusElement, "NO MAPPED HIT — NOT CLEAR");
  assert.equal(statusElement.dataset.tone, "pending");
  context.setMatrixStatus(statusElement, "VERIFY — NO TAS AIRPORT/ANEF SERVICE");
  assert.equal(statusElement.dataset.tone, "partial");
  context.setMatrixStatus(statusElement, "PARTIAL — MAPPED VALUE");
  assert.equal(statusElement.dataset.tone, "partial");
});

test("unit addresses retain their unit and parcel identifiers", () => {
  const context = createReportContext();
  const waAddress = context.parseJurisdictionAddress("WA", "# 4/7 Hartley Street, Perth, WA 6000");
  const actAddress = context.parseJurisdictionAddress("ACT", "6/23 Pigdon Place, Belconnen, ACT 2617");
  assert.equal(waAddress.unitNumber, "4");
  assert.equal(actAddress.unitNumber, "6");
  assert.equal(actAddress.number, "23");
});

test("unit, apartment, flat and suite address formats are covered", () => {
  const context = createReportContext();
  const cases = [
    ["NSW", "Unit 6/23 Pitt Street, Sydney, NSW 2000", "6", "23"],
    ["NSW", "Apartment 12, 45 George Street, Sydney, NSW 2000", "12", "45"],
    ["VIC", "Unit 6/23 Collins Street, Melbourne, VIC 3000", "6", "23"],
    ["QLD", "Flat 4/40 Dales Way, Coomera, QLD 4209", "4", "40"],
    ["WA", "Suite 4/7 Hartley Street, Perth, WA 6000", "4", "7"],
    ["SA", "Apartment 12/14 King William Street, Adelaide, SA 5000", "12", "14"],
    ["TAS", "Unit 3, 10 Davey Street, Hobart, TAS 7000", "3", "10"],
    ["ACT", "Unit 6 23 Pigdon Place, Belconnen, ACT 2617", "6", "23"],
    ["NT", "Flat 2/10 Smith Street, Darwin, NT 0800", "2", "10"]
  ];

  for (const [state, address, unitNumber, streetNumber] of cases) {
    const parsed = context.parseJurisdictionAddress(state, address);
    assert.ok(parsed, `${state} unit address should parse`);
    assert.equal(String(parsed.unitNumber || ""), unitNumber, `${state} unit number`);
    assert.equal(String(parsed.number || "").replace(/[A-Za-z]?$/, "").replace(/-.*/, ""), streetNumber, `${state} street number`);
  }
});

test("suffixes and numeric ranges are preserved", () => {
  const context = createReportContext();
  const cases = [
    ["NSW", "12A-14B Pitt Street, Sydney, NSW 2000", "12A-14B"],
    ["VIC", "12A Collins Street, Melbourne, VIC 3000", "12A"],
    ["QLD", "40A Dales Way, Coomera, QLD 4209", "40A"],
    ["WA", "7-9 Hartley Street, Perth, WA 6000", "7-9"],
    ["SA", "12A King William Street, Adelaide, SA 5000", "12A"],
    ["TAS", "12A Davey Street, Hobart, TAS 7000", "12A"],
    ["ACT", "23A Pigdon Place, Belconnen, ACT 2617", "23A"],
    ["NT", "10-12 Smith Street, Darwin, NT 0800", "10"]
  ];

  for (const [state, address, number] of cases) {
    const parsed = context.parseJurisdictionAddress(state, address);
    assert.ok(parsed, `${state} numbered/range address should parse`);
    if (state === "TAS") {
      assert.equal(`${parsed.number}${parsed.numberSuffix}`, number, `${state} number`);
    } else if (state === "NT") {
      assert.equal(`${parsed.number}${parsed.rangeEnd ? `-${parsed.rangeEnd}` : ""}`, "10-12", `${state} number range`);
    } else {
      assert.equal(parsed.number, number, `${state} number`);
    }
  }
});

test("addresses without postcodes remain accepted where supported", () => {
  const context = createReportContext();
  const cases = [
    ["NSW", "12 Pitt Street, Sydney, NSW"],
    ["VIC", "10 Collins Street, Melbourne, VIC"],
    ["QLD", "40 Dales Way, Coomera, QLD"],
    ["WA", "7 Hartley Street, Perth, WA"],
    ["SA", "12 King William Street, Adelaide, SA"],
    ["TAS", "10 Davey Street, Hobart, TAS"],
    ["ACT", "23 Pigdon Place, Belconnen, ACT"],
    ["NT", "10 Smith Street, Darwin, NT"]
  ];

  for (const [state, address] of cases) {
    assert.ok(context.parseJurisdictionAddress(state, address), `${state} address without postcode should parse`);
  }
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
