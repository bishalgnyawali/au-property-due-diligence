function parseWaAddress(address) {
  const normalized = String(address || "")
    .replace(/\bWESTERN AUSTRALIA\b/i, "WA")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^#\s*/, "");
  const unitAddressMatch = normalized.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([A-Z0-9-]+)\s*\/\s*(\d+[A-Za-z]?(?:-\d+)?)\s+/i);
  const addressWithoutUnit = unitAddressMatch
    ? normalized.replace(unitAddressMatch[0], `${unitAddressMatch[2]} `)
    : normalized;
  const fullMatch = addressWithoutUnit.match(/^\s*(\d+[A-Za-z]?(?:-\d+)?)\s+(.+?)\s*,\s*([^,]+)\s*,?\s*(?:WA)?\s*(\d{4})\s*$/i);
  const noPostcodeMatch = addressWithoutUnit.match(/^\s*(\d+[A-Za-z]?(?:-\d+)?)\s+(.+?)\s*,\s*([^,]+)\s*,?\s*(?:WA)?\s*$/i);
  const unseparatedMatch = addressWithoutUnit.match(/^\s*(\d+[A-Za-z]?(?:-\d+)?)\s+(.+?)\s+([^,]+?)\s+(?:WA)\s+(\d{4})\s*$/i);
  const match = fullMatch || noPostcodeMatch || unseparatedMatch;
  if (!match) return null;

  let street = match[2].trim();
  let locality = (match[3] || "").replace(/\bWA\b/i, "").trim();
  let postcode = match[4] || "";
  if (unseparatedMatch) {
    street = unseparatedMatch[2].trim();
    locality = unseparatedMatch[3].replace(/\bWA\b/i, "").trim();
    postcode = unseparatedMatch[4] || "";
  }
  const streetParts = street.split(/\s+/);
  const suffixes = new Set([
    "ST", "STREET", "RD", "ROAD", "AVE", "AVENUE", "CR", "CRES", "CRESCENT",
    "DR", "DRIVE", "CT", "COURT", "PL", "PLACE", "TCE", "TERRACE", "LN", "LANE",
    "HWY", "HIGHWAY", "WAY", "PDE", "PARADE", "BVD", "BOULEVARD", "CL", "CLOSE",
    "GDNS", "GARDENS", "GR", "GROVE", "RT", "RISE", "TRL", "TRAIL", "SQ", "SQUARE",
    "LOOP", "CCT", "CIRCUIT", "ESP", "ESPLANADE", "LINK", "MEWS"
  ]);
  const typeIndex = streetParts.findIndex((part) => suffixes.has(part.toUpperCase()));
  const type = typeIndex >= 0 ? streetParts[typeIndex] : "";
  const nameParts = typeIndex >= 0
    ? streetParts.slice(0, typeIndex)
    : streetParts;
  return {
    number: match[1],
    roadName: nameParts.join(" ").trim(),
    roadType: type || "",
    locality,
    postcode,
    unitNumber: unitAddressMatch?.[1] || ""
  };
}

function polygonCentroid(rings) {
  const ring = rings?.[0];
  if (!ring?.length) return null;
  const longitudes = ring.map((point) => point[0]);
  const latitudes = ring.map((point) => point[1]);
  return {
    longitude: (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
    latitude: (Math.min(...latitudes) + Math.max(...latitudes)) / 2
  };
}


async function runLiveWAChecks(report) {
  if (report.state !== "WA") {
    liveCheckDetail.textContent = "Live WA parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsed = parseWaAddress(report.address);
  if (!parsed || !parsed.roadName) {
    liveCheckTitle.textContent = "Parcel check could not be matched";
    liveCheckDetail.textContent = "Use a full street address in the form '42 Pepperell Cres, Leda, WA 6170'.";
    console.warn("WA address parser did not match:", report.address);
    return;
  }

  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running Live WA Checks";
  liveCheckDetail.textContent = parsed.unitNumber
    ? `This address includes unit ${parsed.unitNumber}. Landgate's simplified cadastral layer resolves the parent parcel only; unit-level geometry and title are not confirmed, so map results are parent-parcel context only.`
    : "Resolving the simplified Landgate parcel and querying the current DFES bushfire-prone property layer.";

  try {
    const roadName = parsed.roadName.replace(/'/g, "").toUpperCase();
    const locality = parsed.locality.replace(/'/g, "").toUpperCase();
    const roadNumber = parsed.number.replace(/'/g, "");
    const addressWheres = [
      `road_number_1='${roadNumber}' AND road_name LIKE '%${roadName}%' AND locality='${locality}'`,
      `road_number_1='${roadNumber}' AND road_name LIKE '%${roadName}%'`,
      `road_number_1='${roadNumber}' AND road_name='${roadName}'`
    ];

    let feature = null;
    let addressData = null;
    for (const addressWhere of addressWheres) {
      const addressUrl = "https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Places_and_Addresses/MapServer/4/query"
        + "?where=" + encodeURIComponent(addressWhere)
        + "&outFields=objectid,land_id,road_number_1,road_name,road_type,lot_number,locality"
        + "&returnGeometry=true&outSR=4326&resultRecordCount=25&f=pjson";
      const addressResponse = await fetch(addressUrl);
      if (!addressResponse.ok) throw new Error(`Landgate parcel query failed (${addressResponse.status})`);
      addressData = await addressResponse.json();
      feature = (addressData.features || []).find((candidate) => {
        const attributes = candidate.attributes || {};
        const candidateNumber = String(attributes.road_number_1 || "").trim();
        const candidateRoad = String(attributes.road_name || "").replace(/\s+/g, " ").toUpperCase();
        return candidateNumber === roadNumber && candidateRoad.includes(roadName);
      });
      if (feature) break;
    }
    if (!feature?.geometry?.rings?.length) {
      liveCheckTitle.textContent = parsed.unitNumber ? "Parent parcel match not confirmed" : "Parcel match not confirmed";
      liveCheckDetail.textContent = parsed.unitNumber
        ? `VERIFY ON PORTAL: no matching Landgate simplified parent parcel was returned for unit ${parsed.unitNumber}. Check the exact address and lot/plan.`
        : "VERIFY ON PORTAL: no matching Landgate simplified parcel was returned. Check the exact address and lot/plan.";
      return;
    }

    const parcelGeometry = feature.geometry;
    const geometryParam = encodeURIComponent(JSON.stringify({ ...parcelGeometry, spatialReference: { wkid: 4326 } }));
    const bushfireUrl = "https://public-services.slip.wa.gov.au/public/rest/services/Landgate_Public_Maps/Map_of_Bush_Fire_Prone_Areas_3/MapServer/6/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=designation,designationdate,lga,comments,land_id_number,polygontype"
      + "&returnGeometry=false&f=pjson";
    const bushfireResponse = await fetch(bushfireUrl);
    if (!bushfireResponse.ok) throw new Error(`DFES parcel query failed (${bushfireResponse.status})`);
    const bushfireData = await bushfireResponse.json();

    const planningBase = "https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Property_and_Planning/MapServer";
    const regionSchemeUrl = planningBase + "/48/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=rs_code,descriptio,label,rs_class,reg_scheme"
      + "&returnGeometry=false&f=pjson";
    const structurePlanUrl = planningBase + "/32/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=filenumber,alt_title,status,adopted_by,adopted_date,endorsed_date,expiry_date,lot_yield,dwell_yield,population_yield,sp_area_ha,type"
      + "&returnGeometry=false&f=pjson";
    const perthAirportUrl = planningBase + "/77/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=*"
      + "&returnGeometry=false&f=pjson";
    const jandakotAirportUrl = planningBase + "/78/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=*"
      + "&returnGeometry=false&f=pjson";
    const [regionSchemeResponse, structurePlanResponse, perthAirportResponse, jandakotAirportResponse] = await Promise.all([
      fetch(regionSchemeUrl),
      fetch(structurePlanUrl),
      fetch(perthAirportUrl),
      fetch(jandakotAirportUrl)
    ]);
    if (!regionSchemeResponse.ok) throw new Error(`WA region-scheme query failed (${regionSchemeResponse.status})`);
    if (!structurePlanResponse.ok) throw new Error(`WA structure-plan query failed (${structurePlanResponse.status})`);
    if (!perthAirportResponse.ok || !jandakotAirportResponse.ok) throw new Error("One or more WA airport planning layer queries failed");
    const [regionSchemeData, structurePlanData, perthAirportData, jandakotAirportData] = await Promise.all([
      regionSchemeResponse.json(),
      structurePlanResponse.json(),
      perthAirportResponse.json(),
      jandakotAirportResponse.json()
    ]);
    const regionScheme = regionSchemeData.features?.[0]?.attributes;
    const structurePlan = structurePlanData.features?.[0]?.attributes;
    const perthAirport = perthAirportData.features?.[0]?.attributes;
    const jandakotAirport = jandakotAirportData.features?.[0]?.attributes;

    const waterBase = "https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Water/MapServer";
    const floodDevelopmentUrl = waterBase + "/54/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=location,hydronym,fpm"
      + "&returnGeometry=false&f=pjson";
    const floodWayFringeUrl = waterBase + "/23/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=ext_type,location,vert_datum,source,comments"
      + "&returnGeometry=false&f=pjson";
    const floodplainUrl = waterBase + "/21/query"
      + "?geometry=" + geometryParam
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + "&outFields=ext_type,location,hyd_name,source,comments"
      + "&returnGeometry=false&f=pjson";
    const [floodDevelopmentResponse, floodWayFringeResponse, floodplainResponse] = await Promise.all([
      fetch(floodDevelopmentUrl),
      fetch(floodWayFringeUrl),
      fetch(floodplainUrl)
    ]);
    if (![
      floodDevelopmentResponse,
      floodWayFringeResponse,
      floodplainResponse
    ].every((response) => response.ok)) {
      throw new Error("One or more WA flood layer queries failed");
    }
    const [floodDevelopmentData, floodWayFringeData, floodplainData] = await Promise.all([
      floodDevelopmentResponse.json(),
      floodWayFringeResponse.json(),
      floodplainResponse.json()
    ]);
    const floodDevelopment = floodDevelopmentData.features?.[0]?.attributes;
    const floodWayFringe = floodWayFringeData.features?.[0]?.attributes;
    const floodplain = floodplainData.features?.[0]?.attributes;

    const utilitiesBase = "https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Infrastructure_and_Utilities/MapServer";
    const queryUtilityLayer = (layer, fields, geometry = geometryParam) =>
      `${utilitiesBase}/${layer}/query`
      + "?geometry=" + geometry
      + "&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects"
      + `&outFields=${encodeURIComponent(fields)}&returnGeometry=false&f=pjson`;
    const centroid = polygonCentroid(parcelGeometry.rings);
    const nearbyEnvelope = centroid
      ? encodeURIComponent(JSON.stringify({
          xmin: centroid.longitude - 0.0028,
          ymin: centroid.latitude - 0.0028,
          xmax: centroid.longitude + 0.0028,
          ymax: centroid.latitude + 0.0028,
          spatialReference: { wkid: 4326 }
        }))
      : geometryParam;
    const [
      transmissionResponse,
      overheadResponse,
      substationResponse,
      bufferResponse,
      waterPipeResponse,
      sewerPipeResponse,
      drainagePipeResponse
    ] = await Promise.all([
      fetch(queryUtilityLayer(72, "plantno,label,polemat,poletype", nearbyEnvelope)),
      fetch(queryUtilityLayer(75, "plantno,status,networktyp", geometryParam)),
      fetch(queryUtilityLayer(78, "plantno,type,name,status", nearbyEnvelope)),
      fetch(queryUtilityLayer(35, "buffer_type,asset_type,infrastructure_type", geometryParam)),
      fetch(queryUtilityLayer(20, "plantno,status", geometryParam)),
      fetch(queryUtilityLayer(17, "plantno,status", geometryParam)),
      fetch(queryUtilityLayer(23, "plantno,status", geometryParam))
    ]);
    if (![
      transmissionResponse,
      overheadResponse,
      substationResponse,
      bufferResponse,
      waterPipeResponse,
      sewerPipeResponse,
      drainagePipeResponse
    ].every((response) => response.ok)) {
      throw new Error("One or more WA utility layer queries failed");
    }
    const [
      transmissionData,
      overheadData,
      substationData,
      bufferData,
      waterPipeData,
      sewerPipeData,
      drainagePipeData
    ] = await Promise.all([
      transmissionResponse.json(),
      overheadResponse.json(),
      substationResponse.json(),
      bufferResponse.json(),
      waterPipeResponse.json(),
      sewerPipeResponse.json(),
      drainagePipeResponse.json()
    ]);
    const transmissionFeatures = transmissionData.features || [];
    const overheadFeatures = overheadData.features || [];
    const substationFeatures = substationData.features || [];
    const bufferFeatures = bufferData.features || [];
    const waterPipeFeatures = waterPipeData.features || [];
    const sewerPipeFeatures = sewerPipeData.features || [];
    const drainagePipeFeatures = drainagePipeData.features || [];
    const features = bushfireData.features || [];
    const hasBpa = features.some((item) =>
      /bush fire prone/i.test(item.attributes?.designation || "")
      || item.attributes?.polygontype === "BPA"
    );

    liveCheckTitle.textContent = hasBpa ? "BUSHFIRE: FLAG — live parcel intersects BPA" : "BUSHFIRE: NOT CONFIRMED — no BPA intersection returned";
    liveCheckDetail.textContent = hasBpa
      ? `Confirmed intersection with the current DFES Property Boundaries BPA layer. Verify parcel designation and map revision before relying on this result.`
      : `No Bush Fire Prone Area intersection was returned for the matched simplified parcel. VERIFY ON PORTAL if the map or address is disputed.`;

    const bushfireRow = riskMatrix.querySelector('[data-category="Bushfire Risk"]');
    if (bushfireRow) {
      const status = bushfireRow.querySelector(".matrix-status");
      setMatrixStatus(status, hasBpa ? "FLAG" : "VERIFY ON PORTAL");
      const actionCell = bushfireRow.cells[2];
      actionCell.textContent = hasBpa
        ? "INTERSECTS the DFES Property Boundaries BPA (LGATE-260). Confirm BAL, local planning controls and the current designated map."
        : "No BPA intersection returned for the matched simplified parcel. Recheck the exact lot/plan and DFES map.";
    }

    const planningRow = riskMatrix.querySelector('[data-category="Planning Zone"]');
    if (planningRow) {
      setMatrixStatus(planningRow.querySelector(".matrix-status"), regionScheme ? "CONFIRMED — REGION SCHEME" : "VERIFY ON PORTAL");
      planningRow.cells[2].textContent = regionScheme
        ? `${regionScheme.reg_scheme || "Region scheme"} — ${regionScheme.descriptio || regionScheme.rs_class || "zone/reserve"} (${regionScheme.rs_class || "zone/reserve"}). This is a region-scheme result, not the local R-Code or scheme zoning.`
        : "No WA Region Scheme zone/reserve feature returned. Verify local planning scheme, R-Codes and zoning on PlanWA.";
    }

    const heritageRow = riskMatrix.querySelector('[data-category="Heritage / Character"]');
    if (heritageRow) {
      setMatrixStatus(heritageRow.querySelector(".matrix-status"), "VERIFY — INHERIT");
      heritageRow.cells[2].textContent =
        `Search inHerit for ${parsed.roadName}${parsed.roadType ? ` ${parsed.roadType}` : ""}, ${parsed.locality}${parsed.postcode ? ` ${parsed.postcode}` : ""}. Confirm State Register status, Municipal Inventory/local heritage list and heritage character controls with the LGA. No parcel heritage layer result was available.`;
    }

    const developmentRow = riskMatrix.querySelector('[data-category="Zoning Development Potential"]');
    if (developmentRow) {
      const details = [];
      if (structurePlan) {
        details.push(`Structure plan: ${structurePlan.alt_title || structurePlan.filenumber || "feature intersects"} (${structurePlan.status || "status not supplied"})`);
        if (structurePlan.lot_yield) details.push(`Lot yield: ${structurePlan.lot_yield}`);
        if (structurePlan.dwell_yield) details.push(`Dwelling yield: ${structurePlan.dwell_yield}`);
      } else {
        details.push("No structure-plan boundary intersected the matched parcel.");
      }
      details.push("Local R-Codes, density and minimum-lot controls require the LGA scheme.");
      setMatrixStatus(developmentRow.querySelector(".matrix-status"), structurePlan ? "PROVISIONAL" : "PARTIAL");
      developmentRow.cells[2].textContent = details.join(" ");
    }

    const floodRow = riskMatrix.querySelector('[data-category="Flood / Overland Flow"]');
    if (floodRow) {
      const floodDetails = [];
      if (floodWayFringe) {
        floodDetails.push(`1% AEP floodway/flood-fringe area: ${floodWayFringe.ext_type || "feature intersects"}.`);
      }
      if (floodDevelopment) {
        floodDetails.push(`1% AEP floodplain development control area: ${floodDevelopment.location || "feature intersects"}${floodDevelopment.hydronym ? ` — ${floodDevelopment.hydronym}` : ""}.`);
      }
      if (floodplain) {
        floodDetails.push(`Floodplain mapping: ${floodplain.ext_type || "feature intersects"}${floodplain.hyd_name ? ` — ${floodplain.hyd_name}` : ""}.`);
      }
      if (!floodDetails.length) {
        floodDetails.push("No intersecting SLIP DWER flood polygon was returned. No-clear determination should not be inferred; verify council and property-specific flood studies.");
      }
      const floodStatus = floodWayFringe || floodDevelopment || floodplain
        ? "FLAG"
        : "VERIFY ON PORTAL";
      setMatrixStatus(floodRow.querySelector(".matrix-status"), floodStatus);
      floodRow.cells[2].textContent = floodDetails.join(" ");
    }

    const airportRow = riskMatrix.querySelector('[data-category="Airport / Flight Path"]');
    if (airportRow) {
      const airportHits = [];
      if (perthAirport) airportHits.push("Perth Airport SPP 5.1 planning area");
      if (jandakotAirport) airportHits.push("Jandakot Airport SPP 5.3 planning area");
      const action = airportHits.length
        ? `FLAG — intersects ${airportHits.join(" and ")}. Check ANEF contours, aircraft-noise disclosure and operational flight paths with WebTrak.`
        : "No Perth or Jandakot airport planning polygon intersected the matched parcel. Flight-path and ANEF verification still required.";
      setMatrixStatus(airportRow.querySelector(".matrix-status"), airportHits.length ? "FLAG — SAFEGUARD AREA" : "VERIFY — FLIGHT PATH");
      airportRow.cells[2].textContent = action;
    }

    const utilitiesRow = riskMatrix.querySelector('[data-category="Utilities / Easements"]');
    if (utilitiesRow) {
      const utilityHits = [];
      if (transmissionFeatures.length) utilityHits.push(`${transmissionFeatures.length} transmission-tower feature(s) within ~300 m`);
      if (overheadFeatures.length) utilityHits.push(`${overheadFeatures.length} overhead-carrier intersection(s)`);
      if (substationFeatures.length) utilityHits.push(`${substationFeatures.length} substation/transformer feature(s) within ~300 m`);
      if (bufferFeatures.length) utilityHits.push(`${bufferFeatures.length} infrastructure buffer-area intersection(s)`);
      if (waterPipeFeatures.length) utilityHits.push(`${waterPipeFeatures.length} water-pipe intersection(s)`);
      if (sewerPipeFeatures.length) utilityHits.push(`${sewerPipeFeatures.length} sewer-pipe intersection(s)`);
      if (drainagePipeFeatures.length) utilityHits.push(`${drainagePipeFeatures.length} drainage-pipe intersection(s)`);
      setMatrixStatus(utilitiesRow.querySelector(".matrix-status"), utilityHits.length ? "PARTIAL — MAPPED HITS" : "PARTIAL — NO MAPPED HIT");
      utilitiesRow.cells[2].textContent = utilityHits.length
        ? `${utilityHits.join("; ")}. Title easements, RFNSA mobile sites and non-mapped council infrastructure still require verification.`
        : "No intersecting or ~300 m-mapped utility feature was returned in the selected public layers. Title easements, RFNSA mobile sites and council infrastructure still require verification.";
    }

    liveCheckTitle.textContent = [
      ...(parsed.unitNumber ? ["UNIT NOT VERIFIED — PARENT PARCEL CONTEXT ONLY"] : []),
      hasBpa ? "BUSHFIRE: FLAG" : "BUSHFIRE: NO BPA INTERSECTION",
      regionScheme ? "REGION SCHEME: CONFIRMED" : "REGION SCHEME: VERIFY",
      floodWayFringe || floodDevelopment || floodplain ? "FLOOD: FLAG" : "FLOOD: NOT VERIFIED",
      perthAirport || jandakotAirport ? "AIRPORT: FLAG" : "AIRPORT: VERIFY",
      transmissionFeatures.length || overheadFeatures.length || substationFeatures.length || bufferFeatures.length || waterPipeFeatures.length || sewerPipeFeatures.length || drainagePipeFeatures.length
        ? "UTILITIES: MAPPED HITS"
        : "UTILITIES: PARTIAL",
      "HERITAGE: VERIFY"
    ].join(" · ");
    liveCheckDetail.textContent = [
      ...(parsed.unitNumber
        ? [`Unit ${parsed.unitNumber} was resolved to its parent Landgate parcel; no unit-specific geometry or title was confirmed, so the intersections below are parent-parcel context only.`]
        : []),
      hasBpa
        ? "DFES Property Boundaries BPA intersection confirmed."
        : "No BPA intersection returned; verify the exact parcel.",
      regionScheme
        ? `MRS Region Scheme: ${regionScheme.descriptio || regionScheme.rs_class || "zone/reserve"}`
        : "No Region Scheme zone/reserve feature returned.",
      floodWayFringe || floodDevelopment || floodplain
        ? "Official SLIP/DWER flood mapping intersects the matched parcel."
        : "No DWER flood polygon was returned; confirm 1% AEP and local overland-flow information.",
      perthAirport || jandakotAirport
        ? `Airport planning polygon intersection: ${perthAirport ? "Perth Airport " : ""}${jandakotAirport ? "Jandakot Airport " : ""}.`
        : "No Perth/Jandakot airport planning polygon intersection returned.",
      transmissionFeatures.length || overheadFeatures.length || substationFeatures.length || bufferFeatures.length || waterPipeFeatures.length || sewerPipeFeatures.length || drainagePipeFeatures.length
        ? "Public utility/data infrastructure features were mapped near or across the parcel."
        : "No public utility feature hit was returned by the selected layers; easements and RFNSA still require checking.",
      `Heritage: search inHerit and the applicable local-government municipal inventory/list for exact place status.`,
      "Local R-Codes and minimum-lot controls still require the applicable LGA planning scheme."
    ].join(" ");

    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = parsed.unitNumber
        ? "Parent parcel context only"
        : "Parcel check connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        ...(parsed.unitNumber ? ["Unit geometry/title not verified; parent parcel checked only."] : []),
        hasBpa ? "Bushfire BPA live intersection found." : "No BPA feature returned.",
        regionScheme ? `Region Scheme: ${regionScheme.descriptio || regionScheme.rs_class}.` : "Region Scheme not returned.",
        structurePlan ? "Structure-plan boundary intersected." : "No structure plan intersected.",
        floodWayFringe || floodDevelopment || floodplain
          ? "DWER flood mapping intersected."
          : "No DWER flood polygon returned; local verification required.",
        perthAirport || jandakotAirport
          ? "Airport safeguarding planning area intersected."
          : "No Perth/Jandakot planning area returned.",
        transmissionFeatures.length || overheadFeatures.length || substationFeatures.length || bufferFeatures.length || waterPipeFeatures.length || sewerPipeFeatures.length || drainagePipeFeatures.length
          ? "Public utility features mapped."
          : "No public utility feature hit returned."
      ].join(" ");
    }

    const lot = feature.attributes?.lot_number;
    if (lot && !parsed.unitNumber) {
      const lotField = document.querySelector('.investor-notes input');
      if (lotField && !lotField.value) lotField.value = `Lot ${lot}`;
    }
  } catch (error) {
    liveCheckTitle.textContent = "Live parcel check unavailable";
    liveCheckDetail.textContent = `${error.message}.${parsed.unitNumber ? " Unit-specific geometry was not confirmed." : ""} VERIFY ON PORTAL using the official DFES map.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}

