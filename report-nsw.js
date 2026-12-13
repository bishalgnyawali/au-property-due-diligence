

function parseNswAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  const postcode = postcodeMatch?.[1] || "";
  if (postcodeMatch) normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");

  const stateMatch = normalized.match(/(?:,\s*|\s+)(NSW|NEW SOUTH WALES|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)\s*$/i);
  if (stateMatch && !/^(?:NSW|NEW SOUTH WALES)$/i.test(stateMatch[1])) return null;
  if (stateMatch) normalized = normalized.slice(0, stateMatch.index).replace(/[,\s]+$/, "");

  const parts = normalized.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  let streetPart = parts[0];
  let locality = parts[1];
  let unitNumber = "";
  if (/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\b/i.test(streetPart) && /^\d/.test(parts[1]) && parts[2]) {
    unitNumber = streetPart.replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    streetPart = parts[1];
    locality = parts[2];
    if (parts.length > 3) return null;
  } else if (parts.length !== 2) {
    return null;
  }

  const unitAddressMatch = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([^/]+?)\s*\/\s*(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/i);
  if (unitAddressMatch) {
    const parsedUnit = unitAddressMatch[1].replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    if (unitNumber && unitNumber.toUpperCase() !== parsedUnit.toUpperCase()) return null;
    unitNumber = parsedUnit;
    streetPart = `${unitAddressMatch[2]} ${unitAddressMatch[3]}`;
  }

  const streetMatch = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (!streetMatch || !locality) return null;
  return {
    number: streetMatch[1],
    street: streetMatch[2],
    locality,
    postcode,
    unitNumber
  };
}

async function runLiveNSWChecks(report) {
  if (report.state !== "NSW") {
    liveCheckDetail.textContent = "Live NSW planning checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseNswAddress(report.address);
  if (!parsedAddress || !parsedAddress.postcode) {
    liveCheckTitle.textContent = "NSW address format not recognized";
    liveCheckDetail.textContent = "Enter a NSW street address, locality and four-digit postcode. No geocode or planning query was run.";
    return;
  }

  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running NSW Planning Portal checks";
  liveCheckDetail.textContent = "Matching the exact address, then querying NSW Planning Portal planning intersections.";
  try {
    const queryAddress = [
      `${parsedAddress.number} ${parsedAddress.street}`,
      parsedAddress.locality,
      "NSW",
      parsedAddress.postcode
    ].filter(Boolean).join(", ");
    const addressUrl = new URL("https://api.apps1.nsw.gov.au/planning/viewersf/V1/ePlanningApi/address");
    addressUrl.searchParams.set("a", queryAddress);
    addressUrl.searchParams.set("noOfRecords", "10");
    const addressResponse = await fetch(addressUrl.toString(), { headers: { "Accept-Language": "en-AU" } });
    if (!addressResponse.ok) throw new Error(`NSW address query returned HTTP ${addressResponse.status}`);
    const addressRecords = await addressResponse.json();
    if (!Array.isArray(addressRecords)) throw new Error("NSW address query returned an unexpected result.");

    const normalizeNswAddress = (value) => String(value || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .replace(/\b(?:STREET)\b/g, "STREET")
      .trim();
    const addressMatches = addressRecords.filter((record) => {
      const candidate = normalizeNswAddress(record.address);
      const number = normalizeNswAddress(parsedAddress.number);
      const street = normalizeNswAddress(parsedAddress.street);
      const locality = normalizeNswAddress(parsedAddress.locality);
      const postcode = normalizeNswAddress(parsedAddress.postcode);
      return candidate.includes(number)
        && candidate.includes(street)
        && candidate.includes(locality)
        && candidate.includes(postcode);
    });
    if (addressMatches.length !== 1) {
      liveCheckTitle.textContent = addressMatches.length ? "NSW address match is ambiguous" : "NSW address match not confirmed";
      liveCheckDetail.textContent = `The NSW Planning Portal returned ${addressMatches.length} exact address matches for "${report.address}". No planning intersections were queried. Verify the exact address in the NSW Planning Portal.`;
      return;
    }

    const propertyId = addressMatches[0].propId;
    if (!propertyId) {
      liveCheckTitle.textContent = "NSW property identifier not confirmed";
      liveCheckDetail.textContent = "The exact address matched, but NSW did not return a property identifier. No planning intersections were queried.";
      return;
    }

    const boundaryResponse = await fetch(`https://api.apps1.nsw.gov.au/planning/viewersf/V1/ePlanningApi/boundary?id=${encodeURIComponent(propertyId)}&Type=property`);
    const intersectionsResponse = await fetch(`https://api.apps1.nsw.gov.au/planning/viewersf/V1/ePlanningApi/layerintersect?type=property&id=${encodeURIComponent(propertyId)}&layers=epi`);
    let airportResponse = { ok: false, status: 0 };
    let airportIntersections = null;
    let airportError = "";
    try {
      airportResponse = await fetch(`https://api.apps1.nsw.gov.au/planning/viewersf/V1/ePlanningApi/layerintersect?type=property&id=${encodeURIComponent(propertyId)}&layers=sepp`);
      if (airportResponse.ok) airportIntersections = await airportResponse.json();
      else airportError = `NSW airport planning query returned HTTP ${airportResponse.status}`;
    } catch (error) {
      airportError = error.message || String(error);
    }
    const dcpResponse = await fetch(`https://api.apps1.nsw.gov.au/planning/viewersf/V1/ePlanningApi/dcp?id=${encodeURIComponent(propertyId)}&Type=property`);
    if (!intersectionsResponse.ok) throw new Error(`NSW planning-intersection query returned HTTP ${intersectionsResponse.status}`);

    const intersections = await intersectionsResponse.json();
    const boundary = boundaryResponse.ok ? await boundaryResponse.json() : null;
    const dcp = dcpResponse.ok ? await dcpResponse.json() : null;
    const layerEntries = Array.isArray(intersections) ? intersections : [];
    const airportEntries = Array.isArray(airportIntersections) ? airportIntersections : [];
    const airportHits = airportEntries.flatMap((entry) => {
      const results = Array.isArray(entry.results) ? entry.results : [];
      return results
        .filter((result) => /airport|anef|flight|noise exposure|ols/i.test(`${entry.layerName || ""} ${Object.values(result).join(" ")}`))
        .map((result) => `${entry.layerName || "NSW airport layer"}: ${result.title || result.Type || result.Label || "mapped intersection"}`);
    });
    const findLayer = (names) => layerEntries.find((entry) =>
      names.some((name) => String(entry.layerName || "").toLowerCase().includes(name))
    );
    const summarizeLayer = (entry) => {
      if (!entry || !Array.isArray(entry.results) || !entry.results.length) return "";
      return entry.results.map((result) => result.title || result.label || result.Type || Object.values(result).find((value) => typeof value === "string"))
        .filter(Boolean).join("; ");
    };
    const zoning = findLayer(["land zoning"]);
    const lotSize = findLayer(["lot size"]);
    const height = findLayer(["height of building"]);
    const heritage = findLayer(["heritage"]);
    const flood = findLayer(["flood"]);
    const bushfire = findLayer(["bushfire"]);
    const lgaName = Array.isArray(dcp) ? dcp.find((item) => item.lgaName)?.lgaName : "";

    const utilityFeatures = await Promise.all([0, 2].map(async (layerId) => {
      if (!Array.isArray(boundary) || !boundary[0]?.geometry) {
        return { layerId, error: "The matched NSW property boundary geometry is unavailable." };
      }
      const params = new URLSearchParams({
        f: "json",
        where: "1=1",
        geometry: JSON.stringify(boundary[0].geometry),
        geometryType: "esriGeometryPolygon",
        inSR: String(boundary[0].geometry.spatialReference?.wkid || 3857),
        spatialRel: "esriSpatialRelIntersects",
        outFields: "*",
        returnGeometry: "false",
        resultRecordCount: "100"
      });
      try {
        const response = await fetch(`https://services.ga.gov.au/gis/rest/services/Electricity_Infrastructure/MapServer/${layerId}/query?${params}`);
        if (!response.ok) throw new Error(`Geoscience Australia electricity query returned HTTP ${response.status}`);
        const data = await response.json();
        if (data.error) throw new Error(data.error.message || "Geoscience Australia electricity query failed");
        return { layerId, features: Array.isArray(data.features) ? data.features : [] };
      } catch (error) {
        return { layerId, error: error.message || String(error) };
      }
    }));
    const powerLineFeatures = utilityFeatures.find((result) => result.layerId === 2)?.features || [];
    const substationFeatures = utilityFeatures.find((result) => result.layerId === 0)?.features || [];
    const utilityErrors = utilityFeatures.filter((result) => result.error);
    const electricitySummary = [
      powerLineFeatures.length ? `${powerLineFeatures.length} mapped power line feature(s) intersect` : "",
      substationFeatures.length ? `${substationFeatures.length} mapped substation feature(s) intersect` : ""
    ].filter(Boolean).join("; ");

    const updateRow = (category, status, detail) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      if (row.cells[2]) row.cells[2].textContent = detail;
    };
    updateRow("Planning Zone", zoning ? "ZONE MAPPED — VERIFY CONTROLS"
      : "NO ZONE HIT — VERIFY", zoning ? `${summarizeLayer(zoning)}. Confirm the LEP/SEPP and current controls.` : "No principal Land Zoning Map hit returned; verify the current LEP/SEPP.");
    updateRow("Heritage / Character", heritage ? "FLAG — HERITAGE MAPPING"
      : "NO MAPPED HIT — VERIFY", heritage ? `${summarizeLayer(heritage)}. Confirm the State Heritage Register and local heritage controls.` : "No selected heritage intersection returned; verify the State Heritage Register and council heritage controls.");
    updateRow("Flood / Overland Flow", flood ? "FLOOD-RELATED MAPPING — VERIFY" : "NO SELECTED FLOOD HIT — NOT CLEAR",
      flood ? `${summarizeLayer(flood)}. Confirm the latest council flood study and property-specific overland flow.` : "No selected NSW Planning Portal flood layer hit returned; this is not a flood clearance.");
    updateRow("Bushfire Risk", bushfire ? "FLAG — BUSHFIRE MAPPING" : "NO MAPPED HIT — NOT CLEAR",
      bushfire ? `${summarizeLayer(bushfire)}. Obtain property-specific bushfire and BAL advice.` : "No selected NSW Bushfire Planning or Bushfire Prone Land hit returned; this is not a bushfire clearance.");
    updateRow("Zoning Development Potential", zoning || lotSize || height ? "MAPPED CONTROLS — VERIFY FEASIBILITY"
      : "CHECK UNAVAILABLE — VERIFY",
      `${zoning ? `Zone: ${summarizeLayer(zoning)}. ` : ""}${lotSize ? `Lot size: ${summarizeLayer(lotSize)}. ` : "Lot-size mapping not returned. "}${height ? `Building height: ${summarizeLayer(height)}. ` : "Building-height mapping not returned. "}Confirm development standards and permit requirements.`);
    updateRow("Airport / Flight Path", airportResponse.ok
      ? airportHits.length ? "AIRPORT-RELATED PLANNING HIT — VERIFY" : "NO PORTAL AIRPORT HIT — NOT CLEAR"
      : "AIRPORT LAYER UNAVAILABLE — VERIFY",
    `${airportHits.length ? airportHits.join("; ") : airportResponse.ok ? "No airport/ANEF/flight-related SEPP intersection returned" : airportError || "NSW airport SEPP intersection service was unavailable"}. Low-altitude flight paths and WebTrak are not covered by this query.`);
    updateRow("Utilities / Easements", utilityErrors.length === utilityFeatures.length
      ? "ELECTRICITY DATA UNAVAILABLE — VERIFY"
      : electricitySummary ? "MAPPED ELECTRICITY ASSET — VERIFY" : "NO MAPPED ELECTRICITY HIT — NOT CLEAR",
    `${electricitySummary || "No Geoscience Australia power line or substation intersected the matched property boundary"}. ${utilityErrors.length ? `Unavailable layers: ${utilityErrors.map((result) => result.error).join("; ")}. ` : ""}This does not query distribution networks, telecommunications, water/gas assets or registered title easements.`);

    const summaryCards = summaryGrid.querySelectorAll(".summary-card");
    if (summaryCards[2]) {
      summaryCards[2].querySelector(".summary-value").textContent = "NSW property matched";
      summaryCards[2].querySelector(".summary-detail").textContent = `${addressMatches[0].address}${lgaName ? `; ${lgaName} LGA` : ""}. Planning intersections are screening only.`;
    }
    liveCheckTitle.textContent = `NSW property matched${layerEntries.length ? " — planning intersections found" : " — no intersections returned"}`;
    liveCheckDetail.textContent = [
      `${addressMatches[0].address} matched to NSW property ${propertyId}${lgaName ? ` in ${lgaName} LGA` : ""}.`,
      zoning ? `Zoning: ${summarizeLayer(zoning)}.` : "No principal zoning hit returned.",
      lotSize ? `Lot size: ${summarizeLayer(lotSize)}.` : "No principal lot-size hit returned.",
      height ? `Building height: ${summarizeLayer(height)}.` : "No principal building-height hit returned.",
      heritage ? `Heritage: ${summarizeLayer(heritage)}.` : "No selected heritage hit returned.",
      airportHits.length ? `Airport-related planning intersections: ${airportHits.join("; ")}.` : airportResponse.ok ? "No airport-related SEPP intersection returned." : `NSW airport planning intersections were unavailable${airportError ? `: ${airportError}` : ""}.`,
      `Electricity assets: ${electricitySummary || "no mapped power-line or substation intersection returned"}.`,
      !boundary && boundaryResponse?.ok === false ? "Property boundary geometry could not be retrieved." : "",
      "Results are spatial screening only; confirm current LEP/SEPP controls, the title, Lot/Plan and development approval requirements in the NSW Planning Portal."
    ].filter(Boolean).join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "NSW live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the address and planning controls in the NSW Planning Portal.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}
