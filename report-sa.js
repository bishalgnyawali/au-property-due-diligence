const saStreetTypeAliases = {
  ALY: "ALLEY", AV: "AVENUE", AVE: "AVENUE", BLVD: "BOULEVARD", BVD: "BOULEVARD",
  CCT: "CIRCUIT", CIR: "CIRCUIT", CL: "CLOSE", CR: "CRESCENT", CRES: "CRESCENT",
  CT: "COURT", DR: "DRIVE", ESP: "ESPLANADE", GDNS: "GARDENS", GR: "GROVE",
  HWY: "HIGHWAY", LN: "LANE", PDE: "PARADE", PL: "PLACE", PROM: "PROMENADE",
  RD: "ROAD", RSE: "RISE", SQ: "SQUARE", ST: "STREET", TCE: "TERRACE",
  TRK: "TRACK", TRL: "TRAIL", WY: "WAY",
  ALLEY: "ALLEY", AVENUE: "AVENUE", BOULEVARD: "BOULEVARD", CIRCUIT: "CIRCUIT",
  CLOSE: "CLOSE", CRESCENT: "CRESCENT", COURT: "COURT", DRIVE: "DRIVE",
  ESPLANADE: "ESPLANADE", GARDENS: "GARDENS", GROVE: "GROVE", HIGHWAY: "HIGHWAY",
  LANE: "LANE", PARADE: "PARADE", PLACE: "PLACE", PROMENADE: "PROMENADE",
  ROAD: "ROAD", RISE: "RISE", SQUARE: "SQUARE", STREET: "STREET", TERRACE: "TERRACE",
  TRACK: "TRACK", TRAIL: "TRAIL", WAY: "WAY"
};
const saStreetDirectionAliases = {
  E: "EAST", N: "NORTH", NE: "NORTH EAST", NW: "NORTH WEST",
  S: "SOUTH", SE: "SOUTH EAST", SW: "SOUTH WEST", W: "WEST",
  EAST: "EAST", NORTH: "NORTH", NORTHEAST: "NORTH EAST", NORTHWEST: "NORTH WEST",
  SOUTH: "SOUTH", SOUTHEAST: "SOUTH EAST", SOUTHWEST: "SOUTH WEST", WEST: "WEST"
};

function normalizeSaText(value) {
  return String(value === null || value === undefined ? "" : value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function normalizeSaNumber(value) {
  return String(value === null || value === undefined ? "" : value)
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9-]/g, "");
}

function normalizeSaStreetType(value) {
  const type = normalizeSaText(value);
  return saStreetTypeAliases[type] || type;
}

function normalizeSaStreetDirection(value) {
  const direction = normalizeSaText(value);
  return saStreetDirectionAliases[direction] || direction;
}

function parseSaStreet(value) {
  const parts = String(value || "").replace(/\./g, "").split(/\s+/).filter(Boolean);
  let streetDirection = "";
  const lastPart = normalizeSaText(parts[parts.length - 1]);
  const previousPart = normalizeSaText(parts[parts.length - 2]);
  if (saStreetDirectionAliases[lastPart] && saStreetTypeAliases[previousPart]) {
    streetDirection = saStreetDirectionAliases[lastPart];
    parts.pop();
  }

  const typeToken = normalizeSaText(parts[parts.length - 1]);
  const hasStreetType = Object.prototype.hasOwnProperty.call(saStreetTypeAliases, typeToken);
  const streetType = hasStreetType ? saStreetTypeAliases[typeToken] : "";
  const streetName = (hasStreetType ? parts.slice(0, -1) : parts).join(" ").trim();
  return { streetName, streetType, streetDirection };
}

function parseSaAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  const postcode = postcodeMatch?.[1] || "";
  if (postcodeMatch) {
    normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");
  }
  if (/(?:^|[\s,])(?:NSW|VIC|QLD|WA|TAS|ACT|NT)(?=[\s,]|$)/i.test(normalized)) return null;
  normalized = normalized
    .replace(/(?:,\s*|\s+)(?:SA|South Australia)\s*$/i, "")
    .replace(/[,\s]+$/, "");

  const parts = normalized.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  let streetPart = parts[0];
  let locality = parts[1];
  let unitNumber = "";
  if (/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\b/i.test(streetPart) && /^\d/.test(parts[1]) && parts[2]) {
    unitNumber = streetPart.replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    streetPart = parts[1];
    locality = parts[2];
  } else if (parts.length !== 2) {
    return null;
  }

  const unitAddressMatch = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([^/]+?)\s*\/\s*(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/i);
  if (unitAddressMatch) {
    const parsedUnit = unitAddressMatch[1].replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    if (unitNumber && normalizeSaText(unitNumber) !== normalizeSaText(parsedUnit)) return null;
    unitNumber = parsedUnit;
    streetPart = `${unitAddressMatch[2]} ${unitAddressMatch[3]}`;
  }

  const streetMatch = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (!streetMatch || !locality) return null;
  const street = parseSaStreet(streetMatch[2]);
  if (!street.streetName || !street.streetType) return null;

  return {
    number: streetMatch[1],
    ...street,
    locality,
    postcode,
    unitNumber
  };
}

function firstSaAttribute(attributes, names) {
  for (const name of names) {
    const key = Object.keys(attributes || {}).find((attribute) =>
      attribute.toLowerCase() === name.toLowerCase()
    );
    if (key && attributes[key] !== null && attributes[key] !== "") return attributes[key];
  }
  return "";
}

function saAddressCandidateMatches(candidate, parsedAddress) {
  const attributes = candidate.attributes || {};
  const addressType = String(attributes.Addr_type || "").toUpperCase();
  const state = normalizeSaText(attributes.State);
  const score = Number(candidate.score === undefined ? attributes.Score : candidate.score);
  return score >= 95
    && ["ADDRESS", "SUBADDRESS"].includes(addressType)
    && normalizeSaNumber(attributes.HouseNumber) === normalizeSaNumber(parsedAddress.number)
    && normalizeSaText(attributes.StreetName) === normalizeSaText(parsedAddress.streetName)
    && normalizeSaStreetType(attributes.StreetType) === parsedAddress.streetType
    && normalizeSaStreetDirection(attributes.StreetDir) === parsedAddress.streetDirection
    && normalizeSaText(attributes.Locality) === normalizeSaText(parsedAddress.locality)
    && (state === "SA" || state === "SOUTHAUSTRALIA")
    && (!parsedAddress.postcode || String(attributes.Postcode || "").trim() === parsedAddress.postcode)
    && normalizeSaText(attributes.UnitNumber) === normalizeSaText(parsedAddress.unitNumber);
}

const SA_PLANNING_API_ENDPOINT = "https://services.geohub.sa.gov.au/prdep/ePlanningGIS/zonesandoverlays";
// SAPPA exposes this browser-facing key in its public client; it is not user authentication.
const SA_PUBLIC_API_KEY = "BdD9YzUz9X5p1v1eK9ouA3WqmxMMyruz4JGQWaQd";

async function fetchSaServiceJson(url, parameters, label, headers = {}) {
  const queryString = new URLSearchParams(parameters).toString();
  const usePost = queryString.length > 1800;
  const requestUrl = usePost ? url : `${url}?${queryString}`;
  const requestOptions = {
    credentials: "omit",
    headers: { ...headers }
  };
  if (usePost) {
    requestOptions.method = "POST";
    requestOptions.headers["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8";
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

function summarizeSaPlanningRecords(records, limit = 6) {
  const summaries = [...new Set(records.map((record) => {
    const name = String(record.name || record.id || "").trim();
    const value = String(record.value || "").trim();
    const description = String(record.descr || "").trim();
    if (!name) return "";
    const detail = /^\d+(?:\.\d+)?$/.test(value) && description ? description : value;
    if (!detail || normalizeSaText(detail) === normalizeSaText(name)) return name;
    const shortValue = detail.length <= 100 ? detail : `${detail.slice(0, 97)}...`;
    return `${name}: ${shortValue}`;
  }).filter(Boolean))];
  return summaries.length > limit
    ? [...summaries.slice(0, limit), `${summaries.length - limit} more`]
    : summaries;
}

function filterSaPlanningOverlays(overlays, pattern) {
  return overlays.filter((overlay) => pattern.test(String(overlay.name || "")));
}


async function runLiveSAChecks(report) {
  if (report.state !== "SA") {
    liveCheckDetail.textContent = "Live South Australia planning checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseSaAddress(report.address);
  if (!parsedAddress) {
    liveCheckTitle.textContent = "SA address format not recognized";
    liveCheckDetail.textContent = "Enter a street address and suburb (for example, '77 Grenfell Street, Adelaide, SA 5000'). No parcel or overlay query was run.";
    return;
  }

  const locatorRoot = "https://lsa1.geohub.sa.gov.au/arcgis/rest/services/Locators/ALVS2CompositeSearch_Valuation/GeocodeServer";
  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running South Australia address and planning checks";
  liveCheckDetail.textContent = "Matching the exact address with SAPPA, then resolving its valuation reference through SAPPA's Planning and Design Code service.";

  try {
    const geocoderData = await fetchSaServiceJson(`${locatorRoot}/findAddressCandidates`, {
      SingleLine: report.address,
      outFields: "*",
      outSR: "4326",
      maxLocations: "10",
      f: "json"
    }, "SA address locator");
    if (!Array.isArray(geocoderData.candidates)) {
      throw new Error("SA address locator returned no candidate list");
    }

    const exactCandidates = geocoderData.candidates.filter((candidate) =>
      saAddressCandidateMatches(candidate, parsedAddress)
    );
    if (!exactCandidates.length) {
      liveCheckTitle.textContent = "SA address match not confirmed";
      liveCheckDetail.textContent = `The South Australian address locator did not return an exact, high-confidence match for "${report.address}". Check the street number, street type, suburb and postcode. No parcel or overlay query was run.`;
      return;
    }

    const valuations = [...new Set(exactCandidates
      .map((candidate) => String(firstSaAttribute(candidate.attributes, ["Valuation"])).trim())
      .filter(Boolean))];
    if (valuations.length !== 1 || exactCandidates.some((candidate) =>
      !String(firstSaAttribute(candidate.attributes, ["Valuation"])).trim()
    )) {
      liveCheckTitle.textContent = "SA address match is ambiguous";
      liveCheckDetail.textContent = "The exact address locator results did not provide one consistent valuation reference. Confirm the address in SAPPA; no parcel or overlay query was run.";
      return;
    }

    const valuation = valuations[0];
    const planningData = await fetchSaServiceJson(
      SA_PLANNING_API_ENDPOINT,
      { pid: valuation },
      "SAPPA Planning and Design Code",
      { Accept: "application/json", "x-api-key": SA_PUBLIC_API_KEY }
    );
    const planning = planningData.zoningoverlays;
    if (!planning
      || !Array.isArray(planning.zone)
      || !Array.isArray(planning.subzone)
      || !Array.isArray(planning.overlay)
      || !Array.isArray(planning.variation)) {
      throw new Error("SAPPA Planning and Design Code returned an incomplete response");
    }

    const parcelId = String(firstSaAttribute(planningData.PID, ["pid"]) || "")
      .trim()
      .replace(/^['"]+|['"]+$/g, "");
    const localGovernmentAreas = Array.isArray(planningData.LGA) ? planningData.LGA : [];
    const hasMappedRecords = localGovernmentAreas.length
      || planning.zone.length
      || planning.subzone.length
      || planning.overlay.length
      || planning.variation.length;
    if (!parcelId || !hasMappedRecords) {
      liveCheckTitle.textContent = "SA SAPPA planning PID not resolved";
      liveCheckDetail.textContent = `The exact address matched valuation ${valuation}, but SAPPA returned no mapped planning or local-government record for it. No parcel or overlay result is confirmed; check the address in SAPPA and SAILIS.`;
      return;
    }

    const parcelReference = `SAPPA planning PID ${parcelId}; valuation ${valuation}`;
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value) lotField.value = parcelReference;

    const zoneRecords = planning.zone;
    const subzoneRecords = planning.subzone;
    const overlayRecords = planning.overlay;
    const variationRecords = planning.variation;
    const floodOverlays = filterSaPlanningOverlays(overlayRecords, /flood|coastal|inundat/i);
    const bushfireOverlays = filterSaPlanningOverlays(overlayRecords, /bush[\s-]?fire/i);
    const heritageOverlays = filterSaPlanningOverlays(overlayRecords, /heritage|historic/i);
    const environmentOverlays = filterSaPlanningOverlays(
      overlayRecords,
      /native vegetation|vegetation|environment|significant tree|river murray|food production|prescribed wells|water resource|character preservation|noise|air emissions/i
    );
    const airportOverlays = filterSaPlanningOverlays(overlayRecords, /airport|airfield|aircraft/i);
    const planningSummary = [
      ...summarizeSaPlanningRecords(zoneRecords).map((summary) => `Zone ${summary}`),
      ...summarizeSaPlanningRecords(subzoneRecords).map((summary) => `Subzone ${summary}`)
    ];
    const overlaySummary = summarizeSaPlanningRecords(overlayRecords, 8);
    const variationSummary = summarizeSaPlanningRecords(variationRecords, 5);
    const floodSummary = summarizeSaPlanningRecords(floodOverlays);
    const bushfireSummary = summarizeSaPlanningRecords(bushfireOverlays);
    const heritageSummary = summarizeSaPlanningRecords(heritageOverlays);
    const environmentSummary = summarizeSaPlanningRecords(environmentOverlays);
    const airportSummary = summarizeSaPlanningRecords(airportOverlays);
    const addressPoint = {
      x: Number(exactCandidates[0].location?.x),
      y: Number(exactCandidates[0].location?.y),
      spatialReference: { wkid: 4326 }
    };
    const electricityResults = Number.isFinite(addressPoint.x) && Number.isFinite(addressPoint.y)
      ? await queryNationalElectricityAssets(addressPoint, 4326, 500)
      : [
          { label: "Geoscience Australia substations", error: "The exact SAPPA address match did not return usable coordinates.", features: [] },
          { label: "Geoscience Australia power lines", error: "The exact SAPPA address match did not return usable coordinates.", features: [] }
        ];
    const electricityHits = electricityResults.filter((result) => result.features.length);
    const electricityErrors = electricityResults.filter((result) => result.error || result.exceededTransferLimit);
    const electricitySummary = electricityHits.map((result) =>
      `${result.label}: ${result.features.length} feature${result.features.length === 1 ? "" : "s"} within 500 m of the address point`
    );

    const updateRow = (category, status, action) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      row.cells[2].textContent = action;
    };

    const planningAction = `${planningSummary.length ? planningSummary.join("; ") : "No Planning and Design Code zone or subzone was returned"}. Planning PID ${parcelId} resolved for locator valuation ${valuation}. Verify current code policies and controls in SAPPA and with council; this is not a planning certificate or approval determination.`;
    updateRow(
      "Planning Zone",
      zoneRecords.length ? "PROVISIONAL — ZONE MAPPED" : "NO ZONE RETURNED — VERIFY",
      planningAction
    );

    updateRow(
      "Zoning Development Potential",
      zoneRecords.length || subzoneRecords.length ? "VERIFY — P&D CODE" : "VERIFY ON PORTAL",
      `${planningSummary.length ? planningSummary.join("; ") : "No P&D Code zone or subzone was returned"}${overlaySummary.length ? `. P&D Code overlays: ${overlaySummary.join("; ")}` : ". No P&D Code overlay was returned; this is not a clearance"}${variationSummary.length ? `. Variations: ${variationSummary.join("; ")}` : ""}. Confirm land use, building controls, minimum lot size, subdivision feasibility and approvals in the current P&D Code and with council; this check does not determine development feasibility.`
    );

    updateRow(
      "Flood / Overland Flow",
      floodOverlays.length ? "FLAG — P&D FLOOD / COASTAL OVERLAY" : "NO P&D FLOOD HIT — NOT CLEAR",
      `${floodSummary.length ? floodSummary.join("; ") : "No SAPPA Planning and Design Code flood/coastal overlay was returned"}. These are planning-screening records, not a flood study or property-level flood determination. Verify council flood studies, overland flow, stormwater and site levels; no mapped hit is not a flood clearance.`
    );

    updateRow(
      "Bushfire Risk",
      bushfireOverlays.length ? "FLAG — P&D BUSHFIRE OVERLAY" : "NO P&D BUSHFIRE HIT — VERIFY",
      `${bushfireSummary.length ? bushfireSummary.join("; ") : "No SAPPA Planning and Design Code bushfire overlay was returned"}. Confirm current designated bushfire-prone area requirements and obtain site-specific BAL advice where relevant; no mapped hit is not a bushfire clearance.`
    );

    updateRow(
      "Heritage / Character",
      heritageOverlays.length ? "FLAG — P&D HERITAGE OVERLAY" : "NO P&D HERITAGE HIT — VERIFY",
      `${heritageSummary.length ? heritageSummary.join("; ") : "No SAPPA Planning and Design Code heritage overlay was returned"}. Verify State and local heritage records with the relevant authority; planning-overlay data is not formal register confirmation and no mapped hit is not a heritage clearance.`
    );

    updateRow(
      "Environmental / Natural Values",
      environmentOverlays.length ? "FLAG — P&D ENVIRONMENT OVERLAY" : "NO P&D ENVIRONMENT HIT — VERIFY",
      `${environmentSummary.length ? environmentSummary.join("; ") : "No SAPPA Planning and Design Code tree or environmental overlay was returned"}. These records are screening evidence only, not a site survey or environmental clearance; check separate native-vegetation, River Murray, Character Preservation and Environment and Food Production Area mapping with the relevant authority.`
    );

    updateRow(
      "Airport / Flight Path",
      airportOverlays.length ? "AIRPORT / AIRFIELD OVERLAY MAPPED" : "NO P&D AIRPORT HIT — FLIGHT PATH NOT CLEAR",
      `${airportSummary.length ? airportSummary.join("; ") : "No airport, airfield or aircraft Planning and Design Code overlay was returned"}. Planning overlays do not provide ANEF, aircraft-noise or flight-path mapping; check Airservices WebTrak and applicable airport-planning sources.`
    );

    updateRow(
      "Utilities / Easements",
      electricityErrors.length ? (electricityHits.length ? "PARTIAL — ELECTRICITY PROXIMITY" : "ELECTRICITY DATA UNAVAILABLE — TITLE REQUIRED")
        : electricityHits.length ? "MAPPED ELECTRICITY NEAR ADDRESS — VERIFY" : "NO MAPPED ELECTRICITY WITHIN 500 M — NOT CLEAR",
      `${electricitySummary.length ? electricitySummary.join("; ") : "No national power line or substation feature returned within 500 m of the matched address point"}${electricityErrors.length ? `. Layer issues: ${electricityErrors.map((result) => result.error || `${result.label} result truncated`).join("; ")}` : ""}. SAPPA does not return parcel geometry; this address-point screen does not confirm parcel intersections, local distribution, other utilities or registered easements. Obtain a current SAILIS title and plan search and verify with the relevant utility.`
    );

    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = "South Australia planning data connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        `${parcelReference}; resolved from the exact locator valuation.`,
        planningSummary.length ? `${planningSummary.join("; ")}.` : "No zone/subzone returned; planning verification remains necessary.",
        floodOverlays.length ? "A P&D Code flood/coastal overlay was returned; this is not a flood determination." : "No P&D Code flood overlay returned; flood risk is not cleared.",
        heritageOverlays.length ? "A P&D Code heritage-related overlay was returned." : "No P&D Code heritage overlay returned; register and local checks remain necessary.",
        `Parcel geometry, bushfire-prone area, wider natural values, airport noise, ${electricityHits.length ? "local utility assets" : "utility assets"}, title interests and council confirmation require separate verification.`
      ].join(" ");
    }

    liveCheckTitle.textContent = [
      "SA VALUATION-LINKED SAPPA PID",
      zoneRecords.length ? "P&D CODE ZONE RETURNED" : "PLANNING: VERIFY",
      floodOverlays.length ? "P&D FLOOD OVERLAY RETURNED" : "FLOOD: NOT CLEARED",
      bushfireOverlays.length ? "P&D BUSHFIRE OVERLAY RETURNED" : "",
      heritageOverlays.length ? "P&D HERITAGE OVERLAY RETURNED" : "",
      environmentOverlays.length ? "P&D ENVIRONMENT OVERLAY RETURNED" : "",
      airportOverlays.length ? "P&D AIRPORT / AIRFIELD OVERLAY RETURNED" : ""
    ].filter(Boolean).join(" · ");
    liveCheckDetail.textContent = [
      `${exactCandidates[0].address || report.address}. SAPPA returned planning PID ${parcelId} for locator valuation ${valuation}.`,
      "The planning service does not return parcel geometry or address fields; confirm the boundary in SAPPA and ownership/title interests in SAILIS.",
      `Planning overlays are screening evidence only. ${electricitySummary.length ? `Electricity proximity: ${electricitySummary.join("; ")}. ` : "No national electricity asset hit within 500 m of the address point. "}Parcel geometry, title interests, wider natural values, site-specific flood, bushfire, complete utility coverage and airport-noise/flight-path checks remain unverified.`
    ].join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "South Australia live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the exact address, parcel boundary and current Planning and Design Code information with SAPPA and the responsible authorities.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}


