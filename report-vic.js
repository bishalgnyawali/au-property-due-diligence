

const vicStreetTypeAliases = {
  AV: "AVENUE", AVE: "AVENUE", BLVD: "BOULEVARD", BVD: "BOULEVARD",
  CCT: "CIRCUIT", CIR: "CIRCUIT", CL: "CLOSE", CR: "CRESCENT",
  CRES: "CRESCENT", CT: "COURT", DR: "DRIVE", ESP: "ESPLANADE",
  GR: "GROVE", HWY: "HIGHWAY", LN: "LANE", PDE: "PARADE",
  PL: "PLACE", RD: "ROAD", RSE: "RISE", SQ: "SQUARE",
  ST: "STREET", TCE: "TERRACE", TRL: "TRAIL", WY: "WAY"
};
const vicServiceRoot = "https://plan-gis.mapshare.vic.gov.au/arcgis/rest/services";
const vicPropertyService = `${vicServiceRoot}/PlanningPortal/PORTAL_PropertyAndParcel/MapServer`;
const vicZoneService = `${vicServiceRoot}/PlanningPortal/PORTAL_PlanningSchemeZones/MapServer/0`;
const vicOverlayService = `${vicServiceRoot}/PlanningPortal/PORTAL_PlanningSchemeOverlays/MapServer/0`;
const vicBushfireService = `${vicServiceRoot}/Planning/VicPlan_Bushfire/MapServer`;
const vicHeritageService = `${vicServiceRoot}/Planning/VicPlan_Heritage/MapServer/2`;
const vicAirportLayers = [
  { key: "melbourneAnEF20", label: "Melbourne Airport ANEF 20", url: `${vicServiceRoot}/Planning/Melbourne_Airport_Master_Plan_2022_VicPlan/MapServer/12` },
  { key: "melbourneAnEF25", label: "Melbourne Airport ANEF 25", url: `${vicServiceRoot}/Planning/Melbourne_Airport_Master_Plan_2022_VicPlan/MapServer/11` },
  { key: "melbourneAnEF30", label: "Melbourne Airport ANEF 30", url: `${vicServiceRoot}/Planning/Melbourne_Airport_Master_Plan_2022_VicPlan/MapServer/10` },
  { key: "melbourneAnEF35", label: "Melbourne Airport ANEF 35", url: `${vicServiceRoot}/Planning/Melbourne_Airport_Master_Plan_2022_VicPlan/MapServer/9` },
  { key: "avalonAnEF", label: "Avalon Airport ANEF 2031", url: `${vicServiceRoot}/Radius/Airport_environs/MapServer/3` }
];
const vicElectricityLayers = [
  { key: "substations", label: "Geoscience Australia substations", url: "https://services.ga.gov.au/gis/rest/services/Electricity_Infrastructure/MapServer/0" },
  { key: "powerLines", label: "Geoscience Australia power lines", url: "https://services.ga.gov.au/gis/rest/services/Electricity_Infrastructure/MapServer/2" }
];

function normalizeVicAddressLabel(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeVicStreet(value) {
  const words = normalizeVicAddressLabel(value).split(" ").filter(Boolean);
  const lastWord = words[words.length - 1];
  if (vicStreetTypeAliases[lastWord]) words[words.length - 1] = vicStreetTypeAliases[lastWord];
  return words.join(" ");
}

function parseVicAddress(address) {
  const normalized = cleanReportAddress(String(address || "").replace(/^\s*#\s*/, ""))
    .replace(/\s+/g, " ")
    .trim();
  const parts = normalized.split(",").map((part) => part.trim()).filter(Boolean);
  const stateMatch = normalized.match(/\b(VIC|VICTORIA|NSW|QLD|WA|SA|TAS|ACT|NT)\b(?:\s+\d{4})?\s*$/i);
  if (parts.length < 2 || (stateMatch && !/^(?:VIC|VICTORIA)$/i.test(stateMatch[1]))) return null;

  let streetPart = parts[0].replace(/^\s*#\s*/, "");
  let locality = parts[1]
    .replace(/\b(?:VIC|VICTORIA|AUSTRALIA)\b/gi, "")
    .replace(/\b\d{4}\b/g, "")
    .trim();
  let unitNumber = "";

  if (/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\b/i.test(streetPart) && /^\d/.test(parts[1] || "") && parts[2]) {
    unitNumber = streetPart.replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    streetPart = parts[1];
    locality = parts[2]
      .replace(/\b(?:VIC|VICTORIA|AUSTRALIA)\b/gi, "")
      .replace(/\b\d{4}\b/g, "")
      .trim();
  }

  const slashUnit = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([A-Z0-9-]+)\s*\/\s*(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/i);
  if (slashUnit) {
    unitNumber = slashUnit[1];
    streetPart = `${slashUnit[2]} ${slashUnit[3]}`;
  }

  const streetMatch = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (!streetMatch || !locality) return null;

  const street = normalizeVicStreet(streetMatch[2]);
  const uniqueHouseAddress = normalizeVicAddressLabel(`${streetMatch[1]} ${street} ${locality}`);
  const postcode = normalized.match(/\b(\d{4})\b/)?.[1] || "";
  return {
    number: streetMatch[1],
    street,
    locality,
    postcode,
    unitNumber,
    uniqueHouseAddress,
    expectedPropertyAddress: normalizeVicAddressLabel(`${uniqueHouseAddress} ${postcode}`)
  };
}

function escapeVicSql(value) {
  return String(value || "").replace(/'/g, "''");
}

function buildVicPropertyWhere(parsedAddress) {
  const streetParts = parsedAddress.street.split(" ");
  streetParts.pop();
  const roadName = streetParts.join(" ");
  const houseNumber = parsedAddress.number.match(/^\d+/)?.[0];
  const houseSuffix = parsedAddress.number.slice(houseNumber.length);
  return [
    `ADD_HOUSE_NUMBER_1 = ${Number(houseNumber)}`,
    `ADD_ROAD_NAME = '${escapeVicSql(roadName)}'`,
    `ADD_LOCALITY_NAME = '${escapeVicSql(parsedAddress.locality.toUpperCase())}'`,
    "ADD_STATE = 'VIC'",
    parsedAddress.postcode ? `ADD_POSTCODE = '${escapeVicSql(parsedAddress.postcode)}'` : "",
    houseSuffix ? `ADD_HOUSE_SUFFIX_1 = '${escapeVicSql(houseSuffix)}'` : ""
  ].filter(Boolean).join(" AND ");
}

async function fetchVicArcgisJson(url, parameters, label) {
  const queryString = new URLSearchParams({ f: "json", ...parameters }).toString();
  const usePost = queryString.length > 1800;
  const requestUrl = usePost ? url : `${url}?${queryString}`;
  const requestOptions = { credentials: "omit" };
  if (usePost) {
    requestOptions.method = "POST";
    requestOptions.headers = { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" };
    requestOptions.body = queryString;
  }

  const response = await fetch(requestUrl, requestOptions);
  if (!response.ok) throw new Error(`${label} query returned HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) {
    throw new Error(`${label} query failed${data.error.code ? ` (${data.error.code})` : ""}: ${data.error.message || "unknown service error"}`);
  }
  return data;
}

async function queryVicFeatureLayer(layerUrl, parameters, label) {
  const data = await fetchVicArcgisJson(`${layerUrl}/query`, {
    outFields: "*",
    returnGeometry: "false",
    ...parameters
  }, label);
  if (!Array.isArray(data.features)) throw new Error(`${label} query returned no feature list`);
  return data;
}

async function queryVicLayers(definitions, geometry) {
  return Promise.all(definitions.map(async (definition) => {
    try {
      const data = await queryVicFeatureLayer(definition.url, {
        geometry: JSON.stringify(geometry),
        geometryType: "esriGeometryPolygon",
        inSR: "4283",
        outSR: "4283",
        spatialRel: "esriSpatialRelIntersects",
        outFields: definition.outFields || "*",
        returnGeometry: "false",
        resultRecordCount: "100"
      }, definition.label);
      return { ...definition, features: data.features, exceededTransferLimit: Boolean(data.exceededTransferLimit) };
    } catch (error) {
      return { ...definition, error: error.message || String(error) };
    }
  }));
}

function firstVicAttribute(attributes, names) {
  for (const name of names) {
    const key = Object.keys(attributes || {}).find((attribute) => attribute.toLowerCase() === name.toLowerCase());
    if (key && attributes[key] !== null && attributes[key] !== "") return attributes[key];
  }
  return "";
}

function vicAddressFeatureMatches(feature, parsedAddress) {
  const attributes = feature.attributes || {};
  const suffix = firstVicAttribute(attributes, ["ADD_HOUSE_SUFFIX_1"]);
  const street = normalizeVicStreet(
    `${firstVicAttribute(attributes, ["ADD_ROAD_NAME"])} ${firstVicAttribute(attributes, ["ADD_ROAD_TYPE"])}`
  );
  const normalizedAddress = normalizeVicAddressLabel(
    `${firstVicAttribute(attributes, ["ADD_HOUSE_NUMBER_1"])}${suffix} ${street} ${firstVicAttribute(attributes, ["ADD_LOCALITY_NAME"])}`
  );
  const expectedNumber = normalizeVicAddressLabel(parsedAddress.number);
  return normalizedAddress === parsedAddress.uniqueHouseAddress
    && normalizeVicAddressLabel(firstVicAttribute(attributes, ["ADD_HOUSE_NUMBER_1"]) + suffix) === expectedNumber
    && String(firstVicAttribute(attributes, ["ADD_STATE"])).toUpperCase() === "VIC"
    && (!parsedAddress.postcode || String(firstVicAttribute(attributes, ["ADD_POSTCODE"])) === parsedAddress.postcode);
}

function summarizeVicFeatures(features, fields) {
  return [...new Set((features || []).map((feature) =>
    fields.map((field) => firstVicAttribute(feature.attributes, [field])).filter(Boolean).join(" — ")
  ).filter(Boolean))].slice(0, 5);
}

async function runLiveVICChecks(report) {
  if (report.state !== "VIC") {
    liveCheckDetail.textContent = "Live Victorian parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseVicAddress(report.address);
  if (!parsedAddress) {
    liveCheckTitle.textContent = "VIC address format not recognized";
    liveCheckDetail.textContent = "Enter a Victorian street address, locality and postcode. No parcel or overlay query was run.";
    return;
  }

  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running Victorian parcel and planning checks";
  liveCheckDetail.textContent = "Matching an exact VicPlan property to one spatially matching cadastral parcel before checking selected layers.";
  try {
    const propertyData = await queryVicFeatureLayer(`${vicPropertyService}/0`, {
      where: buildVicPropertyWhere(parsedAddress),
      outFields: "PROP_PFI,PROP_STATUS,ADD_EZI_ADDRESS,ADD_HOUSE_NUMBER_1,ADD_HOUSE_SUFFIX_1,ADD_ROAD_NAME,ADD_ROAD_TYPE,ADD_LOCALITY_NAME,ADD_STATE,ADD_POSTCODE",
      returnGeometry: "true",
      outSR: "4283",
      resultRecordCount: "100"
    }, "VicPlan property service");
    if (propertyData.exceededTransferLimit) {
      liveCheckTitle.textContent = "VIC property search is ambiguous";
      liveCheckDetail.textContent = "VicPlan truncated the address search, so a unique property match cannot be confirmed. No parcel or overlay query was run.";
      return;
    }
    const propertyMatches = propertyData.features.filter((feature) => vicAddressFeatureMatches(feature, parsedAddress));
    if (propertyMatches.length !== 1) {
      liveCheckTitle.textContent = propertyMatches.length ? "VIC property match is ambiguous" : "VIC property match not confirmed";
      liveCheckDetail.textContent = `VicPlan returned ${propertyMatches.length} exact property matches for "${report.address}". No parcel or overlay query was run. Verify the address and postcode in VicPlan.`;
      return;
    }

    const property = propertyMatches[0];
    const propertyId = firstVicAttribute(property.attributes, ["PROP_PFI"]);
    if (!propertyId || !property.geometry?.rings?.length) {
      liveCheckTitle.textContent = "VIC property geometry not confirmed";
      liveCheckDetail.textContent = "The exact property record did not include a usable mapped property geometry. No overlay query was run.";
      return;
    }

    const parcelData = await queryVicFeatureLayer(`${vicPropertyService}/1`, {
      where: "1=1",
      geometry: JSON.stringify(property.geometry),
      geometryType: "esriGeometryPolygon",
      inSR: "4283",
      spatialRel: "esriSpatialRelContains",
      outFields: "PARCEL_PFI,PARCEL_SPI,PARCEL_STATUS,PARCEL_PLAN_NUMBER,PARCEL_LOT_NUMBER",
      returnGeometry: "true",
      outSR: "4283",
      resultRecordCount: "20"
    }, "VicPlan parcel service");
    if (parcelData.exceededTransferLimit) {
      liveCheckTitle.textContent = "VIC parcel search is ambiguous";
      liveCheckDetail.textContent = "VicPlan truncated the spatial parcel search, so a unique cadastral parcel cannot be confirmed. No overlay query was run.";
      return;
    }
    const parcelMatches = parcelData.features.filter((feature) =>
      feature.geometry?.rings?.length
    );
    if (parcelMatches.length !== 1) {
      liveCheckTitle.textContent = parcelMatches.length ? "VIC parcel match is ambiguous" : "VIC parcel match not confirmed";
      liveCheckDetail.textContent = `The exact property matched, but VicPlan returned ${parcelMatches.length} spatially matching parcel geometries. No overlay query was run. Verify the title and parcel in VicPlan.`;
      return;
    }

    const parcel = parcelMatches[0];
    const geometry = { ...parcel.geometry, spatialReference: { wkid: 4283 } };
    const layers = await queryVicLayers([
      { key: "zones", label: "Planning zones", url: vicZoneService, outFields: "ZONE_CODE,ZONE_DESCRIPTION,ZONE_STATUS,SCHEME_CODE" },
      { key: "overlays", label: "Planning overlays", url: vicOverlayService, outFields: "ZONE_CODE,ZONE_DESCRIPTION,ZONE_STATUS,SCHEME_CODE" },
      { key: "bmo", label: "Bushfire Management Overlay", url: `${vicBushfireService}/0`, outFields: "OBJECTID" },
      { key: "bpa", label: "Bushfire Prone Areas", url: `${vicBushfireService}/1`, outFields: "OBJECTID" },
      { key: "heritage", label: "Victorian Heritage Register", url: vicHeritageService, outFields: "OBJECTID" },
      ...vicAirportLayers,
      ...vicElectricityLayers
    ], geometry);
    const byKey = new Map(layers.map((layer) => [layer.key, layer]));
    const result = (key) => byKey.get(key);
    const hasFeatures = (key) => Boolean(result(key)?.features?.length);
    const errors = layers.filter((layer) => layer.error || layer.exceededTransferLimit);
    const layerSummary = (key, fields) => {
      const layer = result(key);
      const details = summarizeVicFeatures(layer?.features, fields);
      return `${layer?.label || key}${details.length ? `: ${details.join("; ")}` : ": no intersecting feature returned"}${layer?.exceededTransferLimit ? " (result truncated)" : ""}`;
    };
    const updateRow = (category, status, detail) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      if (row.cells[2]) row.cells[2].textContent = detail;
    };

    updateRow("Planning Zone", result("zones")?.error ? "CHECK UNAVAILABLE — VERIFY"
      : hasFeatures("zones") ? "ZONE MAPPED — VERIFY CONTROLS" : "NO ZONE HIT — VERIFY",
    `${layerSummary("zones", ["ZONE_CODE", "ZONE_DESCRIPTION"])}. Confirm schedules and current controls in VicPlan.`);
    const flood = result("overlays")?.features?.filter((feature) =>
      /^(?:FO|LSIO|SBO|UFZ)$/i.test(String(firstVicAttribute(feature.attributes, ["ZONE_CODE"])))
    ) || [];
    updateRow("Flood / Overland Flow", result("overlays")?.error ? "CHECK UNAVAILABLE — VERIFY"
      : flood.length ? "FLOOD-RELATED OVERLAY — VERIFY" : "NO SELECTED FLOOD OVERLAY — NOT CLEAR",
    `${flood.length ? summarizeVicFeatures(flood, ["ZONE_CODE", "ZONE_DESCRIPTION"]).join("; ") : "No selected FO, LSIO, SBO or UFZ feature intersected"}. This is a planning overlay screen, not a flood study.`);
    updateRow("Bushfire Risk", errors.some((layer) => ["bmo", "bpa"].includes(layer.key)) ? "CHECK UNAVAILABLE — VERIFY"
      : hasFeatures("bmo") || hasFeatures("bpa") ? "FLAG — MAPPED BUSHFIRE AREA" : "NO MAPPED HIT — NOT CLEAR",
    `${layerSummary("bmo", [])}; ${layerSummary("bpa", [])}. Mapping is not a BAL assessment.`);
    const heritageOverlay = result("overlays")?.features?.filter((feature) =>
      /^HO$/i.test(String(firstVicAttribute(feature.attributes, ["ZONE_CODE"])))
    ) || [];
    updateRow("Heritage / Character", errors.some((layer) => ["overlays", "heritage"].includes(layer.key)) ? "CHECK UNAVAILABLE — VERIFY"
      : heritageOverlay.length || hasFeatures("heritage") ? "FLAG — HERITAGE MAPPING" : "NO MAPPED HIT — VERIFY",
    `${heritageOverlay.length ? summarizeVicFeatures(heritageOverlay, ["ZONE_CODE", "ZONE_DESCRIPTION"]).join("; ") : "No heritage overlay intersected"}; ${layerSummary("heritage", [])}. Confirm status with council and Heritage Victoria.`);

    const airportOverlay = result("overlays")?.features?.filter((feature) =>
      /^(?:AEO|MAEO\d*)$/i.test(String(firstVicAttribute(feature.attributes, ["ZONE_CODE"])))
      || /airport environs|melbourne airport environs/i.test(String(firstVicAttribute(feature.attributes, ["ZONE_DESCRIPTION"])))
    ) || [];
    const airportAnEFKeys = vicAirportLayers.map((layer) => layer.key);
    const airportHits = [
      ...airportOverlay.map((feature) => summarizeVicFeatures([feature], ["ZONE_CODE", "ZONE_DESCRIPTION"]).join("; ")),
      ...airportAnEFKeys.filter(hasFeatures).map((key) => layerSummary(key, ["ANEF"]))
    ].filter(Boolean);
    const airportErrors = errors.filter((layer) => airportAnEFKeys.includes(layer.key));
    updateRow("Airport / Flight Path", airportErrors.length ? "PARTIAL AIRPORT SCREEN — VERIFY"
      : airportHits.length ? "AIRPORT/ANEF MAPPING — VERIFY" : "NO SELECTED AIRPORT HIT — NOT CLEAR",
    `${airportHits.length ? airportHits.join("; ") : "No AEO/MAEO or queried Melbourne/Avalon ANEF intersection returned"}. This does not cover every Victorian airport or low-altitude flight paths; verify WebTrak and airport-specific controls.`);

    const utilityErrors = errors.filter((layer) => ["substations", "powerLines"].includes(layer.key));
    const utilityHits = ["substations", "powerLines"].filter(hasFeatures).map((key) => layerSummary(key, ["VOLTAGE", "NAME", "ASSET_NAME"]));
    updateRow("Utilities / Easements", utilityErrors.length ? "PARTIAL ELECTRICITY SCREEN — VERIFY"
      : utilityHits.length ? "MAPPED ELECTRICITY ASSET — VERIFY" : "NO MAPPED ELECTRICITY HIT — NOT CLEAR",
    `${utilityHits.length ? utilityHits.join("; ") : "No Geoscience Australia mapped substation or power-line intersection returned"}. This does not query local distribution, telecommunications, water/gas assets or registered title easements.`);

    const developmentOverlays = result("overlays")?.features?.filter((feature) =>
      /^(?:DDO|DPO|IPO|DCPO|SBO|PAO)$/i.test(String(firstVicAttribute(feature.attributes, ["ZONE_CODE"])))
    ) || [];
    updateRow("Zoning Development Potential", errors.some((layer) => layer.key === "zones" || layer.key === "overlays")
      ? "PARTIAL ZONE SCREEN — VERIFY FEASIBILITY" : "ZONE/OVERLAY SCREENED — VERIFY FEASIBILITY",
    `${layerSummary("zones", ["ZONE_CODE", "ZONE_DESCRIPTION"])}${developmentOverlays.length ? `; mapped development-related overlays: ${summarizeVicFeatures(developmentOverlays, ["ZONE_CODE", "ZONE_DESCRIPTION"]).join("; ")}` : "; no selected DDO/DPO/IPO/DCPO/SBO/PAO overlay intersected"}. Lot-area standards, density, subdivision, granny-flat/duplex eligibility, title restrictions and permit history still require council/title confirmation.`);

    const parcelAttributes = parcel.attributes || {};
    const plan = firstVicAttribute(parcelAttributes, ["PARCEL_PLAN_NUMBER"]);
    const lot = firstVicAttribute(parcelAttributes, ["PARCEL_LOT_NUMBER"]);
    const spi = firstVicAttribute(parcelAttributes, ["PARCEL_SPI"]);
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value) lotField.value = [lot ? `Lot ${lot}` : "", plan ? `Plan ${plan}` : "", spi].filter(Boolean).join(" / ");
    const summaryCards = summaryGrid.querySelectorAll(".summary-card");
    if (summaryCards[2]) {
      summaryCards[2].querySelector(".summary-value").textContent = "VIC parcel connected";
      summaryCards[2].querySelector(".summary-detail").textContent = `${spi || "Current parcel matched"}; ${hasFeatures("zones") ? "planning zone mapping intersects" : "planning verification required"}. Selected planning, flood, bushfire and heritage layers are screening only.`;
    }
    liveCheckTitle.textContent = `VIC property and parcel matched${errors.length ? " — PARTIAL DATA" : ""}`;
    liveCheckDetail.textContent = [
      `${firstVicAttribute(property.attributes, ["ADD_EZI_ADDRESS"])} matched to one property and one spatially matched parcel (${spi || "parcel reference unavailable"}).`,
      layerSummary("zones", ["ZONE_CODE", "ZONE_DESCRIPTION"]),
      layerSummary("overlays", ["ZONE_CODE", "ZONE_DESCRIPTION"]),
      layerSummary("bmo", []),
      layerSummary("bpa", []),
      layerSummary("heritage", []),
      `Airport screen: ${airportHits.length ? airportHits.join("; ") : "no selected airport/ANEF hit returned"}; low-altitude paths are not covered.`,
      `Electricity screen: ${utilityHits.length ? utilityHits.join("; ") : "no mapped power-line or substation intersection returned"}; title easements are not covered.`,
      errors.length ? `Unavailable or truncated layers: ${errors.map((layer) => `${layer.label}: ${layer.error || "result truncated"}`).join("; ")}.` : "",
      "Planning overlays do not establish ownership, title interests, local flood risk or development feasibility."
    ].filter(Boolean).join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "VIC live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the exact property and current controls in VicPlan.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}
