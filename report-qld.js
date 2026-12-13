function parseQldAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  if (postcodeMatch) {
    normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");
  }
  normalized = normalized
    .replace(/(?:,\s*|\s+)(?:QLD|Queensland)\s*$/i, "")
    .replace(/[,\s]+$/, "");

  const parts = normalized.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  let streetPart = parts[0];
  let locality = parts[1];
  let unitNumber = "";

  if (/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\b/i.test(streetPart) && /^\d/.test(parts[1] || "") && parts[2]) {
    unitNumber = streetPart.replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    streetPart = parts[1];
    locality = parts[2];
  }

  const slashUnit = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([A-Z0-9-]+)\s*\/\s*(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/i);
  if (slashUnit) {
    unitNumber = slashUnit[1];
    streetPart = `${slashUnit[2]} ${slashUnit[3]}`;
  }

  const streetMatch = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (!streetMatch || !parts[1]) return null;

  return {
    number: streetMatch[1],
    street: streetMatch[2],
    locality,
    postcode: postcodeMatch?.[1] || "",
    unitNumber
  };
}

function normalizeQldText(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeQldStreet(value) {
  const streetTypes = {
    AVE: "AVENUE",
    BLVD: "BOULEVARD",
    CL: "CLOSE",
    CR: "CRESCENT",
    CRES: "CRESCENT",
    CT: "COURT",
    DR: "DRIVE",
    HWY: "HIGHWAY",
    LN: "LANE",
    PDE: "PARADE",
    PL: "PLACE",
    RD: "ROAD",
    ST: "STREET",
    TCE: "TERRACE"
  };
  return String(value || "")
    .toUpperCase()
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => streetTypes[part] || part)
    .join(" ");
}

function firstQldAttribute(attributes, names) {
  for (const name of names) {
    const key = Object.keys(attributes || {}).find((attribute) =>
      attribute.toLowerCase() === name.toLowerCase()
    );
    if (key && attributes[key] !== null && attributes[key] !== "") return attributes[key];
  }
  return "";
}

async function queryQldArcgisLayer(layerUrl, geometry, label, returnGeometry = false, distanceMeters = 0) {
  const parameters = new URLSearchParams({
    geometry: JSON.stringify(geometry),
    geometryType: geometry.rings ? "esriGeometryPolygon" : "esriGeometryPoint",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "*",
    returnGeometry: String(returnGeometry),
    f: "json"
  });
  if (distanceMeters > 0) {
    parameters.set("distance", String(distanceMeters));
    parameters.set("units", "esriSRUnit_Meter");
  }
  const requestUrl = `${layerUrl}/query`;
  const usePost = parameters.toString().length > 1800;
  const response = await fetch(
    usePost ? requestUrl : `${requestUrl}?${parameters.toString()}`,
    usePost
      ? {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: parameters.toString()
        }
      : {}
  );
  if (!response.ok) throw new Error(`${label} query returned HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) {
    throw new Error(`${label} query failed${data.error.code ? ` (${data.error.code})` : ""}: ${data.error.message || "unknown service error"}`);
  }
  if (!Array.isArray(data.features)) throw new Error(`${label} query returned no feature list`);
  return data.features;
}

async function queryQldLayers(definitions, geometry) {
  return Promise.all(definitions.map(async (definition) => {
    try {
      const features = await queryQldArcgisLayer(
        definition.url,
        geometry,
        definition.label,
        false,
        definition.distanceMeters || 0
      );
      return { ...definition, features };
    } catch (error) {
      return { ...definition, error: error.message || String(error) };
    }
  }));
}

async function runLiveQLDChecks(report) {
  if (report.state !== "QLD") {
    liveCheckDetail.textContent = "Live Queensland parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseQldAddress(report.address);
  if (!parsedAddress) {
    liveCheckTitle.textContent = "QLD address format not recognized";
    liveCheckDetail.textContent = "Enter a street address and suburb (for example, '40 Dales Way, Coomera, QLD 4209'). No parcel or overlay query was run.";
    return;
  }

  const serviceRoot = "https://spatial-gis.information.qld.gov.au/arcgis/rest/services";
  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running Queensland parcel and overlay checks";
  liveCheckDetail.textContent = "Matching the address to the Queensland Government locator and cadastral parcel, then querying selected public map layers.";

  try {
    const geocoderParameters = new URLSearchParams({
      Address: report.address,
      outFields: "*",
      outSR: "4326",
      f: "pjson"
    });
    const geocoderResponse = await fetch(
      `${serviceRoot}/Location/QldLocator/GeocodeServer/findAddressCandidates?${geocoderParameters.toString()}`
    );
    if (!geocoderResponse.ok) throw new Error(`Queensland address locator returned HTTP ${geocoderResponse.status}`);
    const geocoderData = await geocoderResponse.json();
    if (geocoderData.error) {
      throw new Error(`Queensland address locator failed: ${geocoderData.error.message || "unknown service error"}`);
    }

    const candidate = (geocoderData.candidates || []).find((item) => {
      const attributes = item.attributes || {};
      const location = item.location || {};
      const postcode = firstQldAttribute(attributes, ["ExInfo", "Postal"]);
      const region = firstQldAttribute(attributes, ["Region", "RegionAbbr"]);
      const street = [
        attributes.StPreDir,
        attributes.StName,
        attributes.StType,
        attributes.StDir
      ].filter(Boolean).join(" ");
      return Number(item.score) >= 90
        && attributes.Addr_type === "PointAddress"
        && String(attributes.AddNum || "").trim().toUpperCase() === parsedAddress.number.toUpperCase()
        && normalizeQldStreet(street) === normalizeQldStreet(parsedAddress.street)
        && normalizeQldText(attributes.City) === normalizeQldText(parsedAddress.locality)
        && (!parsedAddress.postcode || !postcode || String(postcode).trim() === parsedAddress.postcode)
        && /Queensland|\bQld\b/i.test(String(region))
        && Number.isFinite(Number(location.x))
        && Number.isFinite(Number(location.y));
    });

    if (!candidate) {
      liveCheckTitle.textContent = "QLD address match not confirmed";
      liveCheckDetail.textContent = `The Queensland locator did not return an exact, high-confidence point-address match for "${report.address}". Check the street number, suburb and postcode. No parcel or overlay query was run.`;
      return;
    }

    const point = {
      x: Number(candidate.location.x),
      y: Number(candidate.location.y),
      spatialReference: { wkid: 4326 }
    };
    const parcelUrl = `${serviceRoot}/PlanningCadastre/LandParcelPropertyFramework/MapServer/4`;
    const parcelFeatures = await queryQldArcgisLayer(parcelUrl, point, "Queensland cadastral parcel", true);
    const matchingParcels = parcelFeatures.filter((feature) => {
      const attributes = feature.attributes || {};
      return String(firstQldAttribute(attributes, ["cover_typ"])).toLowerCase() === "base"
        && /lot type parcel/i.test(String(firstQldAttribute(attributes, ["parcel_typ"])))
        && feature.geometry?.rings?.length;
    });
    if (matchingParcels.length !== 1) {
      liveCheckTitle.textContent = matchingParcels.length ? "QLD parcel match is ambiguous" : "QLD cadastral parcel not confirmed";
      liveCheckDetail.textContent = matchingParcels.length
        ? "More than one base cadastral parcel matched the address point. Confirm the exact lot/plan in official records before relying on overlay results."
        : "The Queensland address matched, but no unique base DCDB parcel was returned at that point. Check the exact lot/plan with official records.";
      return;
    }

    const parcel = matchingParcels[0];
    const parcelAttributes = parcel.attributes || {};
    const lot = firstQldAttribute(parcelAttributes, ["lot"]);
    const plan = firstQldAttribute(parcelAttributes, ["plan"]);
    const lotPlan = lot && plan ? `Lot ${lot} on ${plan}` : String(firstQldAttribute(parcelAttributes, ["lotplan"]) || "Lot/plan not returned");
    const lotArea = Number(firstQldAttribute(parcelAttributes, ["lot_area"]));
    const localAuthority = firstQldAttribute(parcelAttributes, ["shire_name"]);
    const councilName = String(localAuthority || "").trim();
    const councilReference = councilName || "the local government responsible for this parcel";
    const councilPossessive = councilName ? `${councilName}'s` : "the responsible local government's";
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value && lot && plan) lotField.value = `${lotPlan} (DCDB)`;
    updateQldCouncilSourceCard(councilName);

    const definitions = [
      { key: "floodLevel2", label: "FloodCheck Level 2 study boundary", url: `${serviceRoot}/FloodCheck/FloodStudies/MapServer/0` },
      { key: "floodLevel1", label: "FloodCheck Level 1 study boundary", url: `${serviceRoot}/FloodCheck/FloodStudies/MapServer/1` },
      { key: "floodLevel3", label: "FloodCheck Level 3 study boundary", url: `${serviceRoot}/FloodCheck/FloodStudies/MapServer/2` },
      { key: "floodBasic", label: "FloodCheck basic study area", url: `${serviceRoot}/FloodCheck/BasicStudies/MapServer/0` },
      { key: "floodComprehensive", label: "FloodCheck comprehensive study area", url: `${serviceRoot}/FloodCheck/ComprehensiveStudies/MapServer/0` },
      { key: "pda", label: "Priority Development Area", url: `${serviceRoot}/PlanningCadastre/StatePlanning/MapServer/35` },
      { key: "infrastructureDesignation", label: "Infrastructure designation", url: `${serviceRoot}/PlanningCadastre/StatePlanning/MapServer/30` },
      { key: "stateDevelopmentArea", label: "State Development Area", url: `${serviceRoot}/PlanningCadastre/StatePlanning/MapServer/40` },
      { key: "coordinatedProject", label: "Coordinator-General coordinated project", url: `${serviceRoot}/PlanningCadastre/StatePlanning/MapServer/25` },
      { key: "protectedArea", label: "MSES protected area", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/1` },
      { key: "natureRefuge", label: "MSES nature refuge", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/2` },
      { key: "fishHabitat", label: "MSES declared fish habitat area", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/4` },
      {
        key: "msesWetland",
        label: "MSES high ecological significance wetland",
        url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/11`,
        detailFields: ["significance", "wetclass", "datasource"]
      },
      { key: "regulatedVegetation", label: "MSES regulated vegetation (Category B)", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/15` },
      { key: "threatenedHabitat", label: "MSES endangered or vulnerable wildlife habitat", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/21` },
      { key: "koalaCore", label: "MSES SEQ koala habitat (core)", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/23` },
      { key: "koalaRefined", label: "MSES locally refined koala habitat", url: `${serviceRoot}/Environment/MattersOfStateEnvironmentalSignificance/MapServer/24` },
      { key: "wetlandProtection", label: "Wetland protection area", url: `${serviceRoot}/Environment/WetlandProtection/MapServer/1` },
      { key: "wetlandTrigger", label: "Wetland protection trigger area", url: `${serviceRoot}/Environment/WetlandProtection/MapServer/2` },
      { key: "primarySchool", label: "Primary state school catchment", url: `${serviceRoot}/Society/SchoolsAndSchoolCatchments/MapServer/1` },
      { key: "juniorSchool", label: "Junior secondary school catchment", url: `${serviceRoot}/Society/SchoolsAndSchoolCatchments/MapServer/2` },
      { key: "seniorSchool", label: "Senior secondary school catchment", url: `${serviceRoot}/Society/SchoolsAndSchoolCatchments/MapServer/3` },
      { key: "easementParcels", label: "Mapped DCDB easement parcel", url: `${serviceRoot}/PlanningCadastre/LandParcelPropertyFramework/MapServer/9` },
      { key: "airportPlaces", label: "Queensland airport within 5 km", url: `${serviceRoot}/Location/Places/MapServer/19`, distanceMeters: 5000 },
      { key: "airportArea", label: "Queensland mapped airport area", url: `${serviceRoot}/Transportation/OtherTransport/MapServer/175` },
      { key: "airportRunway", label: "Queensland airport runway/taxiway", url: `${serviceRoot}/Transportation/OtherTransport/MapServer/174` }
    ];
    const layerResults = await queryQldLayers(definitions, parcel.geometry);
    const resultsByKey = new Map(layerResults.map((result) => [result.key, result]));
    const resultFor = (key) => resultsByKey.get(key);
    const hitsFor = (keys) => keys.flatMap((key) => {
      const result = resultFor(key);
      return result?.features?.length ? [result] : [];
    });
    const errorsFor = (keys) => keys
      .map((key) => resultFor(key))
      .filter((result) => result?.error);
    const floodKeys = ["floodLevel2", "floodLevel1", "floodLevel3", "floodBasic", "floodComprehensive"];
    const planningKeys = ["pda", "infrastructureDesignation", "stateDevelopmentArea", "coordinatedProject"];
    const environmentKeys = [
      "protectedArea", "natureRefuge", "fishHabitat", "msesWetland", "regulatedVegetation",
      "threatenedHabitat", "koalaCore", "koalaRefined", "wetlandProtection", "wetlandTrigger"
    ];
    const schoolKeys = ["primarySchool", "juniorSchool", "seniorSchool"];
    const floodHits = hitsFor(floodKeys);
    const floodErrors = errorsFor(floodKeys);
    const planningHits = hitsFor(planningKeys);
    const planningErrors = errorsFor(planningKeys);
    const environmentHits = hitsFor(environmentKeys);
    const environmentErrors = errorsFor(environmentKeys);
    const schoolErrors = errorsFor(schoolKeys);
    const easementResult = resultFor("easementParcels");
    const easementErrors = errorsFor(["easementParcels"]);
    const airportKeys = ["airportPlaces", "airportArea", "airportRunway"];
    const airportHits = hitsFor(airportKeys);
    const airportErrors = errorsFor(airportKeys);
    const electricityResults = await queryNationalElectricityAssets(
      parcel.geometry,
      Number(parcel.geometry.spatialReference?.wkid || 4326)
    );
    const electricityHits = electricityResults.filter((result) => result.features.length);
    const electricityErrors = electricityResults.filter((result) => result.error || result.exceededTransferLimit);

    const updateRow = (category, status, action) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      row.cells[2].textContent = action;
    };

    const floodDescription = floodHits.length
      ? floodHits.map((result) => `${result.label} (${result.features.length} feature${result.features.length === 1 ? "" : "s"})`).join("; ")
      : "no study-boundary feature was returned";
    updateRow(
      "Flood / Overland Flow",
      floodErrors.length ? (floodHits.length ? "PARTIAL — STUDY MAPPING" : "CHECK UNAVAILABLE") : (floodHits.length ? "STUDY COVERAGE ONLY" : "NO STUDY FEATURE — NOT CLEAR"),
      `${floodDescription}. FloodCheck indicates the presence of study mapping only; it is not property-level flood-risk data. Obtain exact-lot flood and overland-flow information from ${councilReference}.`
    );

    const planningDescription = planningHits.length
      ? planningHits.map((result) => result.label).join("; ")
      : "no intersecting state-level PDA, infrastructure-designation, State Development Area or Coordinator-General project feature was returned";
    updateRow(
      "Planning Zone",
      planningErrors.length ? (planningHits.length ? "PARTIAL — STATE LAYERS" : "CHECK UNAVAILABLE") : (planningHits.length ? "FLAG — STATE PLANNING AREA" : "VERIFY — LOCAL SCHEME"),
      `${planningDescription}. These are state-level layers, not a local planning-scheme determination. Verify the local zone, overlays, height, density and character controls against the exact parcel in ${councilPossessive} planning scheme.`
    );
    updateRow(
      "Bushfire Risk",
      "VERIFY ON PORTAL",
      `Check current Queensland bushfire-prone area mapping and local planning-scheme controls with ${councilReference}; the live parcel check does not query a property-level bushfire rating.`
    );
    updateRow(
      "Heritage / Character",
      "VERIFY ON PORTAL",
      `Check the Queensland Heritage Register and local heritage, character and demolition controls with ${councilReference}. No local council heritage layer was queried.`
    );

    const environmentDescription = environmentHits.map((result) => {
      const attributes = result.features[0]?.attributes || {};
      const details = (result.detailFields || [])
        .map((field) => firstQldAttribute(attributes, [field]))
        .filter(Boolean);
      const featureCount = result.features.length > 1 ? ` (${result.features.length} features)` : "";
      return `${result.label}${details.length ? ` — ${details.join("; ")}` : ""}${featureCount}`;
    });
    const environmentAction = environmentHits.length
      ? `${environmentDescription.join(". ")}. Confirm mapped significance and any development-assessment requirements with the relevant Queensland authority and ${councilReference}; MSES/wetland mapping is not an approval determination.`
      : "No intersection was returned in the selected Queensland MSES and wetland-protection layers. This is not an environmental clearance; verify local overlays and site conditions.";
    updateRow(
      "Environmental / Wetlands",
      environmentErrors.length ? (environmentHits.length ? "PARTIAL — MAPPED INTERSECTION" : "CHECK UNAVAILABLE") : (environmentHits.length ? "FLAG — MAPPED INTERSECTION" : "NO MAPPED HIT — VERIFY"),
      `${environmentAction}${environmentErrors.length ? ` Unavailable layers: ${environmentErrors.map((result) => result.label).join(", ")}.` : ""}`
    );

    if (planningHits.length || planningErrors.length) {
      const developmentDetails = [
        `${lotPlan}${Number.isFinite(lotArea) ? `; DCDB area ${lotArea.toLocaleString("en-AU")} m²` : ""}`,
        planningHits.length
          ? `State-level mapping returned: ${planningHits.map((result) => result.label).join(", ")}`
          : "No intersecting state-level planning designation was returned",
        `Local zone, minimum-lot/density controls, subdivision and development feasibility require ${councilPossessive} planning scheme and council confirmation`
      ];
      if (planningErrors.length) developmentDetails.push(`Unavailable state layers: ${planningErrors.map((result) => result.label).join(", ")}`);
      updateRow("Zoning Development Potential", planningErrors.length ? "PARTIAL — VERIFY LOCAL SCHEME" : "VERIFY — LOCAL SCHEME", developmentDetails.join(". ") + ".");
    } else {
      updateRow(
        "Zoning Development Potential",
        "VERIFY — LOCAL SCHEME",
        `${lotPlan}${Number.isFinite(lotArea) ? `; DCDB area ${lotArea.toLocaleString("en-AU")} m²` : ""}. Confirm local zoning, minimum lot size, density, subdivision and development controls in ${councilPossessive} planning scheme.`
      );
    }

    const easementCount = easementResult?.features?.length || 0;
    const electricitySummary = electricityHits.map((result) =>
      `${result.label}: ${result.features.length} mapped feature${result.features.length === 1 ? "" : "s"}`
    );
    const utilitySummary = [
      easementCount ? `${easementCount} DCDB easement parcel feature(s)` : "",
      ...electricitySummary
    ].filter(Boolean);
    const utilityIssues = [...easementErrors, ...electricityErrors];
    if (easementErrors.length && electricityErrors.length === electricityResults.length) {
      updateRow(
        "Utilities / Easements",
        "MAPPED ASSET CHECK UNAVAILABLE — TITLE REQUIRED",
        `DCDB easement lookup: ${easementErrors[0].error}. National electricity layers: ${electricityErrors.map((result) => result.error || `${result.label} result truncated`).join("; ")}. Obtain a current title search and confirm services with the relevant providers.`
      );
    } else {
      updateRow(
        "Utilities / Easements",
        utilityIssues.length ? (utilitySummary.length ? "PARTIAL — MAPPED ASSET/EASEMENT" : "PARTIAL CHECK — TITLE SEARCH REQUIRED")
          : utilitySummary.length ? "MAPPED ASSET/EASEMENT — TITLE VERIFY" : "NO MAPPED HIT — TITLE SEARCH REQUIRED",
        `${utilitySummary.length ? utilitySummary.join("; ") : "No mapped DCDB easement parcel or national electricity asset intersected the parcel"}${utilityIssues.length ? `. Layer issues: ${utilityIssues.map((result) => result.error || `${result.label} result truncated`).join("; ")}.` : ""} Neither public layer shows all registered title easements or local utility assets; obtain a current title search and confirm services with the relevant providers.`
      );
    }

    updateRow(
      "Airport / Flight Path",
      airportErrors.length ? (airportHits.length ? "PARTIAL — AIRPORT PROXIMITY SCREEN" : "AIRPORT LAYERS UNAVAILABLE — VERIFY")
        : airportHits.length ? "AIRPORT PROXIMITY / AREA MAPPED — VERIFY" : "NO SELECTED AIRPORT HIT — NOT CLEAR",
      `${airportHits.length ? airportHits.map((result) => `${result.label} (${result.features.length} feature${result.features.length === 1 ? "" : "s"})`).join("; ") : "No Queensland airport point within 5 km, airport-area or runway intersection returned"}. Queensland mapping is not ANEF or low-altitude flight-path data; check Airservices WebTrak and airport-specific controls.${airportErrors.length ? ` Unavailable layers: ${airportErrors.map((result) => `${result.label}: ${result.error}`).join("; ")}.` : ""}`
    );

    const schoolCard = Array.from(suburbGrid.children).find((card) =>
      card.querySelector("strong")?.textContent === "School Catchments"
    );
    if (schoolCard) {
      const schoolResults = [
        ["Primary", resultFor("primarySchool")],
        ["Junior secondary", resultFor("juniorSchool")],
        ["Senior secondary", resultFor("seniorSchool")]
      ].map(([label, result]) => {
        if (result?.error) return `${label}: unavailable`;
        const names = (result?.features || [])
          .map((feature) => firstQldAttribute(feature.attributes, ["centre_name"]))
          .filter(Boolean);
        return `${label}: ${names.length ? names.join(", ") : "no catchment feature returned"}`;
      });
      const schoolDisclaimer = "Verify boundaries and enrolment availability in EdMap; a mapped catchment does not guarantee enrolment.";
      schoolCard.querySelector("p").textContent = `${schoolResults.join(" | ")}. ${schoolDisclaimer}${schoolErrors.length ? ` Unavailable layers: ${schoolErrors.map((result) => result.label).join(", ")}.` : ""}`;
    }

    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = "Queensland parcel connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        `${lotPlan}${Number.isFinite(lotArea) ? ` (${lotArea.toLocaleString("en-AU")} m²)` : ""}.`,
        councilName ? `Matched local authority: ${councilName}.` : "Local authority not returned; identify it from the parcel location, not postcode.",
        environmentHits.length ? "MSES/wetland mapping intersects." : "No selected MSES/wetland hit returned.",
        floodHits.length ? "FloodCheck study mapping intersects; it is not a flood-risk result." : "No FloodCheck study boundary returned; flood risk is not cleared.",
        `${councilPossessive} planning, property-level flood, bushfire, heritage, ANEF/flight-path and title checks still require verification.`,
        airportHits.length ? "Mapped Queensland airport-related feature returned." : "No airport feature returned; airport risk is not cleared.",
        electricityHits.length ? "Mapped national electricity infrastructure intersects the parcel." : "No national electricity feature hit returned; local utilities and easements remain unchecked."
      ].join(" ");
    }

    liveCheckTitle.textContent = [
      "QLD PARCEL MATCHED",
      environmentHits.length ? "MSES/WETLAND MAPPING HIT" : "ENVIRONMENT: VERIFY",
      floodHits.length ? "FLOODCHECK STUDY AREA" : "FLOOD RISK: NOT CLEARED",
      layerResults.some((result) => result.error) ? "PARTIAL DATA" : ""
    ].filter(Boolean).join(" · ");
    liveCheckDetail.textContent = `${candidate.address || candidate.attributes?.LongLabel || report.address}. ${lotPlan}${Number.isFinite(lotArea) ? `; DCDB area ${lotArea.toLocaleString("en-AU")} m²` : ""}${councilName ? `; local authority ${councilName}` : ""}. ${floodDescription}. FloodCheck is not a property-level flood-risk assessment. ${airportHits.length ? `Queensland airport screen: ${airportHits.map((result) => result.label).join("; ")}. ` : "No selected Queensland airport feature returned; flight-path risk is not cleared. "}${electricityHits.length ? `Electricity screen: ${electricitySummary.join("; ")}. ` : "No national electricity feature hit returned; local network and title easements remain unchecked. "}Confirm ${councilPossessive} zoning, local flood/overland flow, bushfire, heritage, ANEF/flight path, title easements and approvals with the relevant authorities.`;
  } catch (error) {
    liveCheckTitle.textContent = "Queensland live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the address and parcel with Queensland Government and the appropriate local council sources.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}


