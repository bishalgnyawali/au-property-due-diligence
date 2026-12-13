function normalizeNtStreetType(value) {
  const type = String(value || "").toUpperCase().replace(/\./g, "").trim();
  return ntStreetTypeAliases[type] || type;
}

function normalizeNtText(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function parseNtAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  if (postcodeMatch) {
    normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");
  }
  let stateCode = "";
  const stateMatch = normalized.match(/(?:,\s*|\s+)(NSW|NEW SOUTH WALES|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)\s*$/i);
  if (stateMatch) {
    stateCode = /^(?:NT|NORTHERN TERRITORY)$/i.test(stateMatch[1]) ? "NT" : "OTHER";
    normalized = normalized.slice(0, stateMatch.index).replace(/[,\s]+$/, "");
  }

  const parts = normalized.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  let streetPart = parts[0];
  let locality = parts.slice(1).join(" ").trim();
  let unitNumber = "";
  const separateUnit = streetPart.match(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*([A-Z0-9-]+)$/i);
  if (separateUnit && parts.length > 2) {
    unitNumber = separateUnit[1];
    streetPart = parts[1];
    locality = parts.slice(2).join(" ").trim();
  }

  const slashUnit = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([A-Z0-9-]+)\s*\/\s*(\d+[A-Z]?)(?:\s+(.+))$/i);
  if (slashUnit) {
    unitNumber = slashUnit[1];
    streetPart = `${slashUnit[2]} ${slashUnit[3]}`;
  } else {
    const unitPrefix = streetPart.match(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*([A-Z0-9-]+)\s+(.+)$/i);
    if (unitPrefix) {
      unitNumber = unitPrefix[1];
      streetPart = unitPrefix[2];
    }
  }

  const streetMatch = streetPart.match(/^(\d+)([A-Za-z]?)(?:\s*-\s*(\d+)([A-Za-z]?))?\s+(.+)$/);
  if (!streetMatch || !locality) return null;
  const words = streetMatch[5].replace(/\./g, "").split(/\s+/).filter(Boolean);
  const streetType = normalizeNtStreetType(words[words.length - 1]);
  const hasStreetType = ntCanonicalStreetTypes.has(streetType);
  const streetName = (hasStreetType ? words.slice(0, -1) : words).join(" ").trim();
  if (!streetName) return null;

  return {
    number: streetMatch[1],
    numberSuffix: streetMatch[2].toUpperCase(),
    rangeEnd: streetMatch[3] || "",
    rangeEndSuffix: (streetMatch[4] || "").toUpperCase(),
    streetName,
    streetType: hasStreetType ? streetType : "",
    locality,
    postcode: postcodeMatch?.[1] || "",
    stateCode,
    unitNumber
  };
}

function ntAddressMatches(candidate, address) {
  if (!candidate || candidate.e !== "entity.cadastre") return false;
  const candidateAddress = parseNtAddress(String(candidate.d1 || "").replace(/^Address:\s*/i, ""));
  if (!candidateAddress) return false;
  const candidateVariants = [candidateAddress];
  const streetWords = candidateAddress.streetName.split(/\s+/);
  if (!candidateAddress.numberSuffix && streetWords.length > 1 && /^[A-Z]$/i.test(streetWords[0])) {
    candidateVariants.push({
      ...candidateAddress,
      numberSuffix: streetWords[0].toUpperCase(),
      streetName: streetWords.slice(1).join(" ")
    });
  }
  return candidateVariants.some((variant) =>
    variant.number === address.number
    && variant.numberSuffix === address.numberSuffix
    && variant.rangeEnd === address.rangeEnd
    && variant.rangeEndSuffix === address.rangeEndSuffix
    && normalizeNtText(variant.streetName) === normalizeNtText(address.streetName)
    && variant.streetType === address.streetType
    && normalizeNtText(variant.locality) === normalizeNtText(address.locality)
    && normalizeNtText(variant.unitNumber) === normalizeNtText(address.unitNumber)
  );
}

function ntCadastreRecordMatches(record, address, parcelId) {
  const recordId = String(record?._id || record?.laiskey || "").trim();
  const recordNumber = String(record?.street_number || "").trim();
  const recordNumberPart = String(record?.street_number_part || "").trim().toUpperCase();
  return recordId === String(parcelId).trim()
    && normalizeNtText(`${recordNumber}${recordNumberPart}`) === normalizeNtText(`${address.number}${address.numberSuffix}`)
    && normalizeNtText(record?.street_name) === normalizeNtText(address.streetName)
    && normalizeNtStreetType(record?.street_type) === address.streetType
    && normalizeNtText(record?.suburb) === normalizeNtText(address.locality);
}

async function ntMapsRequest(requestId, entity, data, label) {
  const requestBody = new URLSearchParams({
    "request.id": requestId,
    "request.format": "json",
    "request.context": JSON.stringify({ core: { entity } }),
    "request.data": JSON.stringify(data)
  });
  const response = await fetch("https://nrmaps.nt.gov.au/server/request/execute.do", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: requestBody
  });
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(`${label} returned an invalid response`);
  }
  if (result.loginRequired) {
    throw new Error(`${label} requires an NR Maps session; open NR Maps and retry`);
  }
  if (result.error) {
    throw new Error(`${label} failed: ${result.error.description || result.error.message || "unknown service error"}`);
  }
  return result;
}

function ntSelectionIds(response, entity) {
  const selections = Array.isArray(response) ? response : [response];
  const selection = selections.find((item) => item?.entity === entity) || selections[0];
  return Array.isArray(selection?.ids) ? selection.ids : [];
}

async function queryNtCadastreRecord(parcelId) {
  const entity = "entity.cadastre";
  const previousSelection = await ntMapsRequest(
    "com.cohga.GetSelection",
    entity,
    { entity },
    "NR Maps cadastre selection snapshot"
  );
  const previousIds = ntSelectionIds(previousSelection, entity);
  let data;
  let queryError;
  try {
    await ntMapsRequest(
      "com.cohga.SetSelection",
      entity,
      { entity, id: [parcelId] },
      "NR Maps cadastre selection"
    );
    data = await ntMapsRequest(
      "com.cohga.ExecuteData",
      entity,
      { start: 0, limit: 5, dataId: "data.cadastre", entity },
      "NR Maps cadastre details"
    );
    if (!Array.isArray(data.rows)) throw new Error("NR Maps cadastre details returned no parcel record");
  } catch (error) {
    queryError = error;
  }

  try {
    await ntMapsRequest(
      "com.cohga.SetSelection",
      entity,
      { entity, id: previousIds },
      "NR Maps cadastre selection restore"
    );
  } catch (error) {
    const restoreError = error.message || String(error);
    if (queryError) {
      throw new Error(`${queryError.message || String(queryError)}; restoring the NR Maps cadastre selection also failed: ${restoreError}`);
    }
    throw new Error(`Could not restore the NR Maps cadastre selection: ${restoreError}`);
  }
  if (queryError) throw queryError;
  return data;
}

function ntPolygonShape(geometry) {
  if (geometry?.type !== "Polygon" || !Array.isArray(geometry.coordinates) || !geometry.coordinates.length) {
    throw new Error("NR Maps did not return a supported cadastral polygon");
  }
  const toPoints = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error("NR Maps returned an invalid cadastral polygon ring");
    }
    return ring.map((coordinate) => {
      const x = Number(coordinate?.[0]);
      const y = Number(coordinate?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error("NR Maps returned invalid cadastral coordinates");
      }
      return { type: 0, x, y };
    });
  };
  const points = toPoints(geometry.coordinates[0]);
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  if (firstPoint.x !== lastPoint.x || firstPoint.y !== lastPoint.y) points.push({ ...firstPoint });
  const holes = geometry.coordinates.slice(1).map(toPoints).map((ring) => {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first.x !== last.x || first.y !== last.y) ring.push({ ...first });
    return ring;
  });
  return { type: 5, points, ...(holes.length ? { holes } : {}), crs: "EPSG:4283" };
}

async function queryNtSpatialDataset(definition, shape) {
  const { entity, dataId, label } = definition;
  const previousSelection = await ntMapsRequest(
    "com.cohga.GetSelection",
    entity,
    { entity },
    `${label} selection snapshot`
  );
  const previousIds = ntSelectionIds(previousSelection, entity);
  let queryResult;
  let queryError;
  try {
    const selected = await ntMapsRequest(
      "com.cohga.SelectSpatial",
      entity,
      { shape, operator: "replace", entity, mapContext: {} },
      label
    );
    const selectionInfo = Array.isArray(selected) ? selected.find((item) => item?.entity === entity) : selected;
    const selectedSize = Number(selectionInfo?.size);
    if (!Number.isFinite(selectedSize)) throw new Error(`${label} returned no selection count`);
    if (selectedSize === 0) {
      queryResult = { ...definition, features: [], totalCount: 0 };
    } else {
      const selection = await ntMapsRequest(
        "com.cohga.GetSelection",
        entity,
        { entity },
        `${label} selection`
      );
      const ids = ntSelectionIds(selection, entity);
      if (!ids.length) throw new Error(`${label} returned a selection count without feature identifiers`);
      const data = await ntMapsRequest(
        "com.cohga.ExecuteData",
        entity,
        { start: 0, limit: 50, dataId, entity, ids },
        label
      );
      if (!Array.isArray(data.rows)) throw new Error(`${label} returned no feature list`);
      queryResult = {
        ...definition,
        features: data.rows,
        totalCount: Number.isFinite(Number(data.totalCount)) ? Number(data.totalCount) : data.rows.length
      };
    }
  } catch (error) {
    queryError = error;
  }

  try {
    await ntMapsRequest(
      "com.cohga.SetSelection",
      entity,
      { entity, id: previousIds },
      `${label} selection restore`
    );
  } catch (error) {
    const restoreError = error.message || String(error);
    if (queryError) {
      throw new Error(`${queryError.message || String(queryError)}; restoring the NR Maps selection also failed: ${restoreError}`);
    }
    throw new Error(`Could not restore the NR Maps selection: ${restoreError}`);
  }
  if (queryError) throw queryError;
  return queryResult;
}

function summarizeNtLayers(results) {
  return results.map((result) => {
    const details = [...new Set((result.features || []).slice(0, 4).map((feature) =>
      (result.detailFields || [])
        .map((field) => feature?.[field])
        .filter((value) => value !== null && value !== undefined && String(value).trim())
        .join(" — ")
    ).filter(Boolean))];
    const count = Number.isFinite(result.totalCount) ? result.totalCount : result.features?.length || 0;
    return `${result.label}${details.length ? `: ${details.join("; ")}` : ""}${count > details.length && details.length ? ` (${count} features)` : ""}`;
  });
}

const ntStreetTypeAliases = {
  ALY: "ALLEY", AV: "AVENUE", AVE: "AVENUE", BLVD: "BOULEVARD", BVD: "BOULEVARD",
  CCT: "CIRCUIT", CIR: "CIRCUIT", CL: "CLOSE", CR: "CRESCENT", CRES: "CRESCENT",
  CT: "COURT", DR: "DRIVE", ESP: "ESPLANADE", GDNS: "GARDENS", GR: "GROVE",
  HWY: "HIGHWAY", LN: "LANE", PDE: "PARADE", PL: "PLACE", PROM: "PROMENADE",
  RD: "ROAD", RSE: "RISE", SQ: "SQUARE", ST: "STREET", TCE: "TERRACE",
  TRK: "TRACK", TRL: "TRAIL", WY: "WAY"
};

const ntCanonicalStreetTypes = new Set(Object.values(ntStreetTypeAliases));


async function runLiveNTChecks(report) {
  if (report.state !== "NT") {
    liveCheckDetail.textContent = "Live Northern Territory parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseNtAddress(report.address);
  if (!parsedAddress || (parsedAddress.stateCode && parsedAddress.stateCode !== "NT")) {
    liveCheckTitle.textContent = "NT address format not recognized";
    liveCheckDetail.textContent = "Enter a numbered street address and locality (for example, '1 Langford Smith Dr, Jabiru, NT 0886'). No parcel or overlay query was run.";
    return;
  }

  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running Northern Territory parcel and mapping checks";
  liveCheckDetail.textContent = "Searching NR Maps for one exact cadastral address, confirming its parcel record and geometry, then checking selected spatial layers.";

  try {
    const sessionResponse = await fetch("https://nrmaps.nt.gov.au/nrmaps.html", { credentials: "include" });
    if (!sessionResponse.ok) throw new Error(`NR Maps session request returned HTTP ${sessionResponse.status}`);

    const searchTerm = `${parsedAddress.number}${parsedAddress.numberSuffix} ${parsedAddress.streetName}`;
    const pageSize = 100;
    const maximumCandidates = 500;
    const searchFirstPage = await ntMapsRequest(
      "com.cohga.IndexSearch",
      "entity.cadastre",
      { index: "idx.cadastre", query: searchTerm, start: 0, limit: pageSize },
      "NR Maps cadastral address search"
    );
    if (!Array.isArray(searchFirstPage.results) || !Number.isFinite(Number(searchFirstPage.count))) {
      throw new Error("NR Maps cadastral address search returned an invalid result list");
    }

    const candidateCount = Number(searchFirstPage.count);
    if (candidateCount > maximumCandidates) {
      liveCheckTitle.textContent = "NT address search is too broad";
      liveCheckDetail.textContent = `NR Maps returned ${candidateCount} candidates for "${searchTerm}". Refine the street address before running parcel or overlay checks.`;
      return;
    }
    const candidates = [...searchFirstPage.results];
    while (candidates.length < candidateCount) {
      const nextPage = await ntMapsRequest(
        "com.cohga.IndexSearch",
        "entity.cadastre",
        { index: "idx.cadastre", query: searchTerm, start: candidates.length, limit: pageSize },
        "NR Maps cadastral address search"
      );
      if (!Array.isArray(nextPage.results) || !nextPage.results.length) {
        throw new Error("NR Maps cadastral address search returned an incomplete result list");
      }
      candidates.push(...nextPage.results);
    }

    const exactCandidates = [...new Map(candidates
      .filter((candidate) => ntAddressMatches(candidate, parsedAddress))
      .filter((candidate) => typeof candidate.id === "string" && candidate.id.trim())
      .map((candidate) => [candidate.id.trim(), candidate])).values()];
    if (exactCandidates.length !== 1) {
      liveCheckTitle.textContent = exactCandidates.length
        ? "NT cadastral address is ambiguous"
        : "NT cadastral parcel not confirmed";
      liveCheckDetail.textContent = exactCandidates.length
        ? `NR Maps returned ${exactCandidates.length} exact address records for "${report.address}". Confirm the unit/parcel in NR Maps before any overlay query; no parcel geometry or overlay query was run.`
        : `NR Maps did not return one exact numbered-street and locality match for "${report.address}". Check the address and include a unit number when applicable. No parcel geometry or overlay query was run.`;
      return;
    }

    const matchedAddress = exactCandidates[0];
    const parcelId = matchedAddress.id;
    const parcelIdDisplay = parcelId.replace(/\s+/g, " ").trim();
    const cadastreData = await queryNtCadastreRecord(parcelId);
    const matchingRecords = cadastreData.rows.filter((record) =>
      ntCadastreRecordMatches(record, parsedAddress, parcelId)
    );
    if (matchingRecords.length !== 1 || Number(cadastreData.totalCount) !== 1) {
      liveCheckTitle.textContent = matchingRecords.length
        ? "NT cadastral parcel is ambiguous"
        : "NT cadastral parcel not confirmed";
      liveCheckDetail.textContent = "The NR Maps address index matched, but its selected cadastre record did not uniquely confirm the same street number, street, locality and parcel identifier. No parcel geometry or overlay query was run.";
      return;
    }
    const parcel = matchingRecords[0];

    const geometry = await ntMapsRequest(
      "com.cohga.GetEntityGeometry",
      "entity.cadastre",
      { entity: "entity.cadastre", id: parcelId, crs: "EPSG:4283", format: "geojson" },
      "NR Maps cadastral geometry"
    );
    const parcelShape = ntPolygonShape(geometry);
    const electricityGeometry = {
      rings: [
        parcelShape.points.map((point) => [point.x, point.y]),
        ...(parcelShape.holes || []).map((ring) => ring.map((point) => [point.x, point.y]))
      ],
      spatialReference: { wkid: 4283 }
    };
    const electricityResults = await queryNationalElectricityAssets(electricityGeometry, 4283);
    const electricityHits = electricityResults.filter((result) => result.features.length);
    const electricityIssues = electricityResults.filter((result) => result.error || result.exceededTransferLimit);
    const parcelLabel = String(parcel.parcel_label || parcel.parcel || "").trim();
    const locationName = String(parcel.location_name || "").trim();
    const surveyPlan = String(parcel.survey_plan_number || "").replace(/\s+/g, " ").trim();
    const townPlanningZone = String(parcel.town_planning_zone || "").trim();
    const area = Number(parcel.parcel_area_m2);
    const tenure = String(parcel.tenure_reference_description || "").trim();
    const parcelReference = [
      parcelLabel ? `Parcel ${parcelLabel}` : "",
      locationName,
      surveyPlan ? `Survey Plan ${surveyPlan}` : "",
      Number.isFinite(area) && area > 0 ? `${area.toLocaleString("en-AU")} m²` : "",
      tenure
    ].filter(Boolean).join("; ");
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value) {
      lotField.value = `NR Maps LAISKEY ${parcelIdDisplay}${surveyPlan ? `; Survey Plan ${surveyPlan}` : ""}`;
    }

    const overlayDefinitions = [
      { key: "stormSurgePrimary", entity: "entity.storm_surge_primary", dataId: "data.storm_surge_primary", label: "NR Maps 2100 primary storm-surge scenario", detailFields: ["study_name", "projected_year", "average_recurrence_interval"] },
      { key: "stormSurgeSecondary", entity: "entity.storm_surge_secondary", dataId: "data.storm_surge_secondary", label: "NR Maps 2100 secondary storm-surge scenario", detailFields: ["study_name", "projected_year", "average_recurrence_interval"] },
      { key: "fireManagement", entity: "entity.fire_management_zones", dataId: "data.fire_management_zones", label: "NR Maps fire-management zone", detailFields: ["gaz_name", "short_name", "gaz_date"] },
      { key: "fireProtection", entity: "entity.fire_protection_zones", dataId: "data.fire_protection_zones", label: "NR Maps fire-protection zone", detailFields: ["gaz_name", "short_name", "gaz_date"] },
      { key: "parks", entity: "entity.parksandreserves", dataId: "data.nationalpark", label: "NR Maps parks and reserves", detailFields: ["name", "type", "authority"] },
      { key: "wetlands", entity: "entity.diwa", dataId: "data.diwa", label: "Directory of Important Wetlands", detailFields: ["wetland_name", "wetland_type", "criteria"] },
      { key: "conservation", entity: "entity.sites_cons_significance", dataId: "data.socs", label: "Sites of Conservation Significance", detailFields: ["socs_name", "loc_sig", "region"] }
    ];
    const layerResults = [];
    for (const definition of overlayDefinitions) {
      try {
        layerResults.push(await queryNtSpatialDataset(definition, parcelShape));
      } catch (error) {
        layerResults.push({ ...definition, error: error.message || String(error) });
      }
    }

    const resultsByKey = new Map(layerResults.map((result) => [result.key, result]));
    const resultFor = (key) => resultsByKey.get(key);
    const keysWithFeatures = (keys) => keys.filter((key) => Number(resultFor(key)?.totalCount) > 0);
    const keysWithErrors = (keys) => keys.filter((key) => resultFor(key)?.error);
    const floodKeys = ["stormSurgePrimary", "stormSurgeSecondary"];
    const fireKeys = ["fireManagement", "fireProtection"];
    const environmentKeys = ["parks", "wetlands", "conservation"];
    const floodHits = keysWithFeatures(floodKeys);
    const floodErrors = keysWithErrors(floodKeys);
    const fireHits = keysWithFeatures(fireKeys);
    const fireErrors = keysWithErrors(fireKeys);
    const environmentHits = keysWithFeatures(environmentKeys);
    const environmentErrors = keysWithErrors(environmentKeys);

    const summarizeKeys = (keys) => summarizeNtLayers(keys
      .map((key) => resultFor(key))
      .filter((result) => Number(result?.totalCount) > 0));
    const updateRow = (category, status, action) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      row.cells[2].textContent = action;
    };

    updateRow(
      "Planning Zone",
      townPlanningZone ? "CADASTRE ZONE CODE — VERIFY" : "CHECK UNAVAILABLE — VERIFY",
      `${townPlanningZone ? `NR Maps cadastre reports town-planning code ${townPlanningZone}` : "The NR Maps cadastre record returned no town-planning code"}. This is a cadastral attribute, not a planning certificate or full NT Planning Scheme overlay query; confirm the current zone, controls and applicable plan with DIPL and the relevant local authority.`
    );

    const floodSummary = summarizeKeys(floodHits);
    updateRow(
      "Flood / Overland Flow",
      floodErrors.length ? (floodHits.length ? "PARTIAL — STORM SURGE ONLY" : "CHECK UNAVAILABLE — NOT CLEAR") : (floodHits.length ? "STORM SURGE MAPPED — VERIFY" : "NO STORM SURGE HIT — NOT CLEAR"),
      `${floodSummary.length ? floodSummary.join("; ") : "No feature returned in the selected NR Maps 2100 storm-surge scenarios"}. These scenarios do not assess riverine flood, local drainage, current flood studies or all planning-scheme flood overlays. Check NR Maps and the relevant authority; no hit is not a flood clearance.${floodErrors.length ? ` Unavailable layers: ${floodErrors.map((key) => `${resultFor(key).label}: ${resultFor(key).error}`).join("; ")}.` : ""}`
    );

    const fireSummary = summarizeKeys(fireHits);
    updateRow(
      "Bushfire Risk",
      fireErrors.length ? (fireHits.length ? "PARTIAL — ZONE CONTEXT" : "CHECK UNAVAILABLE — VERIFY") : (fireHits.length ? "FIRE ZONE CONTEXT — NOT RISK RATING" : "NO ZONE HIT — VERIFY"),
      `${fireSummary.length ? fireSummary.join("; ") : "No feature returned in the selected NR Maps fire-management and fire-protection zones"}. These broad zones are not a property-level bushfire-risk or building-compliance assessment; check current Bushfire NT guidance and local controls.${fireErrors.length ? ` Unavailable layers: ${fireErrors.map((key) => `${resultFor(key).label}: ${resultFor(key).error}`).join("; ")}.` : ""}`
    );

    const environmentSummary = summarizeKeys(environmentHits);
    updateRow(
      "Environmental / Natural Values",
      environmentErrors.length ? (environmentHits.length ? "PARTIAL — MAPPED VALUE" : "CHECK UNAVAILABLE — VERIFY") : (environmentHits.length ? "FLAG — MAPPED VALUE" : "NO MAPPED HIT — VERIFY"),
      `${environmentSummary.length ? environmentSummary.join("; ") : "No feature returned in the selected parks/reserves, important-wetlands or conservation-significance layers"}. These are screening layers only; verify site conditions and applicable approvals with the responsible authority.${environmentErrors.length ? ` Unavailable layers: ${environmentErrors.map((key) => `${resultFor(key).label}: ${resultFor(key).error}`).join("; ")}.` : ""}`
    );

    updateRow(
      "Heritage / Character",
      "VERIFY — NO LIVE LAYER",
      "No NT Heritage Register or local heritage overlay query was available through the selected NR Maps services. Search the NT Heritage Register and confirm local controls with the relevant authority."
    );
    const electricitySummary = electricityHits.map((result) =>
      `${result.label}: ${result.features.length} mapped feature${result.features.length === 1 ? "" : "s"}`
    );
    updateRow(
      "Utilities / Easements",
      electricityIssues.length ? (electricityHits.length ? "PARTIAL — MAPPED ELECTRICITY" : "ELECTRICITY DATA UNAVAILABLE — TITLE REQUIRED")
        : electricityHits.length ? "MAPPED ELECTRICITY ASSET — TITLE VERIFY" : "NO MAPPED ELECTRICITY HIT — TITLE REQUIRED",
      `${electricitySummary.length ? electricitySummary.join("; ") : "No national power-line or substation feature intersected the matched parcel"}. This national screen does not cover local distribution, telecommunications, water/gas assets or registered title easements. Obtain a current NT Land Titles Office title and plan search and confirm services with the relevant authorities.${electricityIssues.length ? ` Layer issues: ${electricityIssues.map((result) => result.error || `${result.label} result truncated`).join("; ")}.` : ""}`
    );
    updateRow(
      "Airport / Flight Path",
      "VERIFY — NO NT AIRPORT/NOISE SERVICE",
      "No parcel-level NT airport-environs, ANEF or low-altitude flight-path layer is exposed by the NR Maps services used in this check. Verify airport noise and flight paths with Airservices WebTrak and the relevant airport/operator."
    );
    updateRow(
      "Zoning Development Potential",
      townPlanningZone ? "CADASTRE ZONE CODE — VERIFY FEASIBILITY" : "NO ZONE CODE — VERIFY SCHEME",
      `${parcelReference || "NR Maps cadastral parcel matched"}${townPlanningZone ? `; town-planning code ${townPlanningZone}` : ""}. Confirm the current planning scheme, minimum lot size, subdivision, permitted use, approvals and development feasibility with DIPL and the relevant local authority.`
    );

    const schoolCard = Array.from(suburbGrid.children).find((card) =>
      card.querySelector("strong")?.textContent === "School Catchments"
    );
    if (schoolCard) {
      schoolCard.querySelector("p").textContent = "School intake and enrolment were not queried. Verify the current school catchment and availability directly with NT Department of Education; catchments do not guarantee enrolment.";
    }

    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = "Northern Territory parcel connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        `${parcelReference || "NR Maps cadastral parcel matched"}.`,
        townPlanningZone ? `NR Maps town-planning code ${townPlanningZone}; confirm current controls.` : "No town-planning code returned; planning verification remains necessary.",
        floodHits.length ? "A selected 2100 storm-surge feature intersects; other flood hazards remain unchecked." : "No selected 2100 storm-surge feature returned; flood risk is not cleared.",
        environmentHits.length ? "Selected natural-value mapping intersects." : "No selected natural-value feature returned; environmental clearance is not established.",
        `Bushfire risk, heritage, title/easements, school intake and local planning confirmation require separate verification. ${electricitySummary.length ? electricitySummary.join("; ") : "No national electricity feature hit returned."}`
      ].join(" ");
    }

    const partialData = layerResults.some((result) => result.error || result.exceededTransferLimit)
      || electricityIssues.length > 0;
    const selectionRestoreFailures = layerResults
      .filter((result) => result.error && /restor/i.test(result.error));
    const selectionStatus = selectionRestoreFailures.length
      ? `NR Maps selection restore failed for ${selectionRestoreFailures.map((result) => result.label).join(", ")}; refresh NR Maps to confirm its selection.`
      : "Pre-existing NR Maps spatial selections were restored after each layer query.";
    liveCheckTitle.textContent = [
      "NT PARCEL MATCHED",
      townPlanningZone ? `ZONE CODE ${townPlanningZone}` : "PLANNING: VERIFY",
      floodHits.length ? "STORM SURGE FEATURE" : "FLOOD: NOT CLEARED",
      environmentHits.length ? "NATURAL VALUE MAPPED" : "",
      partialData ? "PARTIAL DATA" : ""
    ].filter(Boolean).join(" · ");
    liveCheckDetail.textContent = [
      `${String(matchedAddress.d1 || report.address).replace(/^Address:\s*/i, "")}. ${parcelReference || "NR Maps cadastral parcel matched"}; matched to one street-number, street, locality and parcel record. NR Maps does not return a postcode for this match.`,
      townPlanningZone ? `Cadastral town-planning code ${townPlanningZone} is indicative only and requires current planning-scheme confirmation.` : "",
      selectionStatus,
      `Riverine/local flood, NT Heritage Register, full planning overlays, bushfire assessment, schools, title/easements and approvals were not verified. ${electricitySummary.length ? `Electricity screen: ${electricitySummary.join("; ")}.` : "No national electricity feature hit returned; local utilities and title easements remain unchecked."} NT airport/flight-path mapping was not available.`
    ].filter(Boolean).join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "Northern Territory live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the exact address and parcel with NR Maps and the responsible NT authorities.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}


