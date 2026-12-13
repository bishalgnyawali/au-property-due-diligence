function normalizeTasStreetType(value) {
  const type = String(value || "").toUpperCase().replace(/\./g, "");
  return tasStreetTypeAliases[type] || type;
}

function normalizeTasStreetSuffix(value) {
  const suffix = String(value || "").toUpperCase().replace(/\./g, "");
  return tasStreetSuffixAliases[suffix] || suffix;
}

function parseTasStreet(value) {
  const parts = String(value || "").replace(/\./g, "").split(/\s+/).filter(Boolean);
  let streetSuffix = "";
  const trailingSuffix = normalizeTasStreetSuffix(parts[parts.length - 1]);
  if (Object.values(tasStreetSuffixAliases).includes(trailingSuffix)) {
    streetSuffix = trailingSuffix;
    parts.pop();
  }
  const streetType = normalizeTasStreetType(parts[parts.length - 1]);
  const hasStreetType = tasCanonicalStreetTypes.has(streetType);
  const streetName = (hasStreetType ? parts.slice(0, -1) : parts).join(" ").trim();
  return {
    streetName,
    streetType: hasStreetType ? streetType : "",
    streetSuffix
  };
}

function parseTasAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  if (postcodeMatch) {
    normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");
  }
  normalized = normalized
    .replace(/(?:,\s*|\s+)(?:TAS|TASMANIA)\s*$/i, "")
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
  }

  const unitAddressMatch = streetPart.match(/^((?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?[^/]+)\s*\/\s*(\d+[A-Za-z]?)\s+(.+)$/i);
  if (unitAddressMatch) {
    unitNumber = unitAddressMatch[1].replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "").trim();
    streetPart = `${unitAddressMatch[2]} ${unitAddressMatch[3]}`;
  }

  const streetMatch = streetPart.match(/^(\d+)([A-Za-z]?)\s+(.+)$/);
  if (!streetMatch || !locality) return null;

  const street = parseTasStreet(streetMatch[3]);
  if (!street.streetName) return null;

  return {
    number: streetMatch[1],
    numberSuffix: streetMatch[2].toUpperCase(),
    ...street,
    locality,
    postcode: postcodeMatch?.[1] || "",
    unitNumber
  };
}

function normalizeTasText(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeTasAddressText(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/\bTASMANIA\b/g, "TAS")
    .replace(/\b(?:AV|AVE)\b/g, "AVENUE")
    .replace(/\b(?:BLVD|BVD)\b/g, "BOULEVARD")
    .replace(/\b(?:CCT|CIR)\b/g, "CIRCUIT")
    .replace(/\bCL\b/g, "CLOSE")
    .replace(/\b(?:CR|CRES)\b/g, "CRESCENT")
    .replace(/\bCT\b/g, "COURT")
    .replace(/\bDR\b/g, "DRIVE")
    .replace(/\bESP\b/g, "ESPLANADE")
    .replace(/\bGR\b/g, "GROVE")
    .replace(/\bHWY\b/g, "HIGHWAY")
    .replace(/\bLN\b/g, "LANE")
    .replace(/\bPDE\b/g, "PARADE")
    .replace(/\bPL\b/g, "PLACE")
    .replace(/\bRD\b/g, "ROAD")
    .replace(/\bSQ\b/g, "SQUARE")
    .replace(/\bST\b/g, "STREET")
    .replace(/\b(?:E|N|NE|NW|S|SE|SW|W)\b/g, (suffix) => tasStreetSuffixAliases[suffix] || suffix)
    .replace(/\bTCE\b/g, "TERRACE")
    .replace(/\bTRL\b/g, "TRAIL")
    .replace(/\bWY\b/g, "WAY")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tasParcelAddressMatches(attributes, parsedAddress) {
  const numberStreet = `${parsedAddress.number}${parsedAddress.numberSuffix} ${parsedAddress.streetName}${parsedAddress.streetType ? ` ${parsedAddress.streetType}` : ""}${parsedAddress.streetSuffix ? ` ${parsedAddress.streetSuffix}` : ""}`;
  const unitPrefixes = parsedAddress.unitNumber
    ? [`${parsedAddress.unitNumber}/`, `UNIT ${parsedAddress.unitNumber} `]
    : [""];
  const expectedAddresses = unitPrefixes.flatMap((unitPrefix) => {
    const base = `${unitPrefix}${numberStreet} ${parsedAddress.locality}`;
    return [
      `${base} TAS ${parsedAddress.postcode}`,
      `${base} TAS`,
      base
    ];
  }).map(normalizeTasAddressText);
  const parcelAddresses = [
    attributes.PROP_ADD,
    [attributes.PROP_ADD1, attributes.PROP_ADD2].filter(Boolean).join(" "),
    attributes.PROP_ADD3
  ].filter(Boolean).map(normalizeTasAddressText);
  return parcelAddresses.some((parcelAddress) => expectedAddresses.includes(parcelAddress));
}

function isTasPrivateParcel(feature) {
  const attributes = feature.attributes || {};
  const privateParcel = [attributes.CAD_TYPE1, attributes.CAD_TYPE2]
    .some((value) => /private parcel/i.test(String(value || "")));
  return privateParcel && feature.geometry?.rings?.length > 0;
}

function firstTasAttribute(attributes, names) {
  for (const name of names) {
    const key = Object.keys(attributes || {}).find((attribute) =>
      attribute.toLowerCase() === name.toLowerCase()
    );
    if (key && attributes[key] !== null && attributes[key] !== "") return attributes[key];
  }
  return "";
}

async function fetchTasArcgisJson(url, parameters, label) {
  const query = new URLSearchParams(parameters);
  const queryString = query.toString();
  const usePost = queryString.length > 1800;
  const requestUrl = usePost ? url : `${url}?${queryString}`;
  const requestOptions = usePost
    ? {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: queryString
      }
    : {};
  const response = await fetch(requestUrl, requestOptions);
  if (!response.ok) throw new Error(`${label} query returned HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) {
    throw new Error(`${label} query failed${data.error.code ? ` (${data.error.code})` : ""}: ${data.error.message || "unknown service error"}`);
  }
  return data;
}

async function queryTasFeatureLayer(layerUrl, parameters, label) {
  const data = await fetchTasArcgisJson(`${layerUrl}/query`, {
    outFields: "*",
    returnGeometry: "false",
    f: "json",
    ...parameters
  }, label);
  if (!Array.isArray(data.features)) throw new Error(`${label} query returned no feature list`);
  return data.features;
}

async function queryTasLayers(definitions, geometry) {
  return Promise.all(definitions.map(async (definition) => {
    try {
      const features = await queryTasFeatureLayer(definition.url, {
        geometry: JSON.stringify(geometry),
        geometryType: "esriGeometryPolygon",
        inSR: "4326",
        outSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        returnGeometry: "false",
        resultRecordCount: "50"
      }, definition.label);
      return { ...definition, features };
    } catch (error) {
      return { ...definition, error: error.message || String(error) };
    }
  }));
}


function tasGeometryExtent(geometry) {
  const points = (geometry.rings || []).flatMap((ring) => ring || []);
  if (!points.length) return null;
  const xValues = points.map((point) => Number(point[0]));
  const yValues = points.map((point) => Number(point[1]));
  if (![...xValues, ...yValues].every(Number.isFinite)) return null;
  return [
    Math.min(...xValues),
    Math.min(...yValues),
    Math.max(...xValues),
    Math.max(...yValues)
  ].join(",");
}

async function queryTasFloodRaster(geometry, serviceRoot) {
  const mapExtent = tasGeometryExtent(geometry);
  if (!mapExtent) throw new Error("Tasmania flood query could not calculate the parcel extent");
  const data = await fetchTasArcgisJson(`${serviceRoot}/Public/SES_FloodMapping/MapServer/identify`, {
    geometry: JSON.stringify(geometry),
    geometryType: "esriGeometryPolygon",
    sr: "4326",
    layers: "all:10,11",
    mapExtent,
    imageDisplay: "400,400,96",
    tolerance: "0",
    returnGeometry: "false",
    f: "json"
  }, "Tasmania 1% AEP flood");
  if (!Array.isArray(data.results)) throw new Error("Tasmania flood query returned no result list");
  return data.results;
}

function summarizeTasLayers(results) {
  return results.map((result) => {
    const details = [...new Set((result.features || []).map((feature) => {
      const attributes = feature.attributes || {};
      return (result.detailFields || [])
        .map((field) => firstTasAttribute(attributes, [field]))
        .filter(Boolean)
        .join(" — ");
    }).filter(Boolean))].slice(0, 4);
    const count = result.features?.length || 0;
    return `${result.label}${details.length ? `: ${details.join("; ")}` : ""}${count > 1 ? ` (${count} features)` : ""}`;
  });
}

function summarizeTasErrors(results) {
  return results.map((result) => `${result.label}: ${result.error}`);
}

const tasStreetTypeAliases = {
  ALY: "ALLEY", AV: "AVENUE", AVE: "AVENUE", BLVD: "BOULEVARD", BVD: "BOULEVARD",
  CCT: "CIRCUIT", CIR: "CIRCUIT", CL: "CLOSE", CR: "CRESCENT", CRES: "CRESCENT",
  CT: "COURT", DR: "DRIVE", ESP: "ESPLANADE", GDNS: "GARDENS", GR: "GROVE",
  HWY: "HIGHWAY", LN: "LANE", PDE: "PARADE", PL: "PLACE", PROM: "PROMENADE",
  RD: "ROAD", RSE: "RISE", SQ: "SQUARE", ST: "STREET", TCE: "TERRACE",
  TRK: "TRACK", TRL: "TRAIL", WY: "WAY"
};
const tasCanonicalStreetTypes = new Set(Object.values(tasStreetTypeAliases));
const tasStreetSuffixAliases = {
  E: "EAST", N: "NORTH", NE: "NORTH EAST", NW: "NORTH WEST",
  S: "SOUTH", SE: "SOUTH EAST", SW: "SOUTH WEST", W: "WEST"
};


async function runLiveTASChecks(report) {
  if (report.state !== "TAS") {
    liveCheckDetail.textContent = "Live Tasmania parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseTasAddress(report.address);
  if (!parsedAddress) {
    liveCheckTitle.textContent = "Tasmania address format not recognized";
    liveCheckDetail.textContent = "Enter a street address and locality (for example, '210 Murray Street, Hobart, TAS 7000'). No parcel or overlay query was run.";
    return;
  }

  const serviceRoot = "https://services.thelist.tas.gov.au/arcgis/rest/services";
  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running Tasmania parcel and mapping checks";
  liveCheckDetail.textContent = "Matching an exact LIST address record to a unique private cadastral parcel before querying selected Tasmanian map layers.";

  try {
    const escapeSql = (value) => String(value || "").replace(/'/g, "''");
    const addressWhere = [
      `STREET_NUMBER_FROM = ${Number(parsedAddress.number)}`,
      `STREET = '${escapeSql(parsedAddress.streetName.toUpperCase())}'`,
      `LOCALITY = '${escapeSql(parsedAddress.locality.toUpperCase())}'`,
      "STATE = 'TAS'",
      parsedAddress.numberSuffix
        ? `STREET_NUMBER_FROM_SUFFIX = '${escapeSql(parsedAddress.numberSuffix)}'`
        : "(STREET_NUMBER_FROM_SUFFIX IS NULL OR STREET_NUMBER_FROM_SUFFIX = '')",
      parsedAddress.streetType
        ? `STREET_TYPE = '${escapeSql(parsedAddress.streetType)}'`
        : "",
      parsedAddress.streetSuffix ? "" : "(STREET_SUFFIX IS NULL OR STREET_SUFFIX = '')",
      parsedAddress.postcode ? `POSTCODE = ${Number(parsedAddress.postcode)}` : "",
      parsedAddress.unitNumber
        ? `UNIT_NUMBER = '${escapeSql(parsedAddress.unitNumber)}'`
        : "(UNIT_NUMBER IS NULL OR UNIT_NUMBER = '')"
    ].filter(Boolean).join(" AND ");
    const addressLayer = `${serviceRoot}/Public/SearchService/MapServer/7`;
    const addressFeatures = await queryTasFeatureLayer(addressLayer, {
      where: addressWhere,
      returnGeometry: "true",
      outSR: "4326",
      resultRecordCount: "50"
    }, "Tasmania address service");
    const exactAddressFeatures = addressFeatures.filter((feature) => {
      const attributes = feature.attributes || {};
      const rangeEnd = attributes.STREET_NUMBER_TO;
      const hasRangeEnd = rangeEnd !== null && rangeEnd !== undefined && rangeEnd !== "";
      return Number(attributes.STREET_NUMBER_FROM) === Number(parsedAddress.number)
        && (!hasRangeEnd || Number(rangeEnd) === Number(parsedAddress.number))
        && normalizeTasText(attributes.STREET_NUMBER_FROM_SUFFIX) === normalizeTasText(parsedAddress.numberSuffix)
        && normalizeTasText(attributes.STREET) === normalizeTasText(parsedAddress.streetName)
        && (!parsedAddress.streetType || normalizeTasStreetType(attributes.STREET_TYPE) === parsedAddress.streetType)
        && normalizeTasStreetSuffix(attributes.STREET_SUFFIX) === parsedAddress.streetSuffix
        && normalizeTasText(attributes.LOCALITY) === normalizeTasText(parsedAddress.locality)
        && normalizeTasText(attributes.STATE) === "TAS"
        && (!parsedAddress.postcode || String(attributes.POSTCODE || "") === parsedAddress.postcode)
        && normalizeTasText(attributes.UNIT_NUMBER) === normalizeTasText(parsedAddress.unitNumber)
        && feature.geometry?.x !== null
        && feature.geometry?.x !== undefined
        && feature.geometry?.y !== null
        && feature.geometry?.y !== undefined
        && Number.isFinite(Number(feature.geometry?.x))
        && Number.isFinite(Number(feature.geometry?.y));
    });

    if (exactAddressFeatures.length !== 1) {
      liveCheckTitle.textContent = exactAddressFeatures.length
        ? "Tasmania address match is ambiguous"
        : "Tasmania address match not confirmed";
      liveCheckDetail.textContent = exactAddressFeatures.length
        ? "More than one exact LIST address record matched. Add the unit number or confirm the address with Land Tasmania; no parcel or overlay query was run."
        : `The LIST address service did not return one exact address record for "${report.address}". Check the street number, street type, locality and postcode. No parcel or overlay query was run.`;
      return;
    }

    const addressFeature = exactAddressFeatures[0];
    const addressAttributes = addressFeature.attributes || {};
    const addressPoint = {
      x: Number(addressFeature.geometry.x),
      y: Number(addressFeature.geometry.y),
      spatialReference: { wkid: 4326 }
    };
    const addressPid = Number(firstTasAttribute(addressAttributes, ["PID"]));
    const parcelLayer = `${serviceRoot}/Public/CadastreParcels/MapServer/0`;
    let parcel = null;
    let parcelMatchMethod = "";
    let pidQueryError = "";

    if (Number.isFinite(addressPid) && addressPid > 0) {
      try {
        const pidFeatures = await queryTasFeatureLayer(parcelLayer, {
          where: `PID = ${addressPid}`,
          returnGeometry: "true",
          outSR: "4326",
          resultRecordCount: "20"
        }, "Tasmania cadastral PID");
        const pidMatches = pidFeatures.filter((feature) =>
          Number(firstTasAttribute(feature.attributes, ["PID"])) === addressPid
          && isTasPrivateParcel(feature)
        );
        if (pidMatches.length > 1) {
          liveCheckTitle.textContent = "Tasmania cadastral parcel match is ambiguous";
          liveCheckDetail.textContent = `The exact LIST address matched PID ${addressPid}, but more than one private cadastral parcel was returned for that PID. Confirm the parcel with Land Tasmania before relying on overlay results.`;
          return;
        }
        if (pidMatches.length === 1) {
          parcel = pidMatches[0];
          parcelMatchMethod = "matching PID";
        }
      } catch (error) {
        pidQueryError = error.message || String(error);
      }
    }

    if (!parcel) {
      let pointFeatures;
      try {
        pointFeatures = await queryTasFeatureLayer(parcelLayer, {
          geometry: JSON.stringify(addressPoint),
          geometryType: "esriGeometryPoint",
          inSR: "4326",
          outSR: "4326",
          spatialRel: "esriSpatialRelIntersects",
          returnGeometry: "true",
          resultRecordCount: "20"
        }, "Tasmania cadastral point match");
      } catch (error) {
        const pointError = error.message || String(error);
        liveCheckTitle.textContent = "Tasmania cadastral parcel not confirmed";
        liveCheckDetail.textContent = `The LIST address matched, but no parcel could be confirmed by PID or exact normalized parcel address. ${pidQueryError ? `PID lookup: ${pidQueryError}. ` : ""}Point lookup: ${pointError}. No overlay query was run.`;
        return;
      }
      const addressMatches = pointFeatures.filter((feature) =>
        isTasPrivateParcel(feature) && tasParcelAddressMatches(feature.attributes || {}, parsedAddress)
      );
      if (addressMatches.length !== 1) {
        const unitHint = parsedAddress.unitNumber
          ? ""
          : " If this is a unit or strata property, include its unit number and rerun the check.";
        const pidHint = Number.isFinite(addressPid) && addressPid > 0
          ? ""
          : " The LIST address record did not include a cadastral PID.";
        liveCheckTitle.textContent = addressMatches.length
          ? "Tasmania cadastral parcel match is ambiguous"
          : "Tasmania cadastral parcel not confirmed";
        liveCheckDetail.textContent = addressMatches.length
          ? `The address point intersected more than one private parcel with the same normalized property address.${unitHint} Confirm the exact parcel with Land Tasmania; no overlay query was run.`
          : `The LIST address matched, but no unique private parcel matched its PID or exact normalized property address.${pidHint}${unitHint} The address point alone is not parcel confirmation. ${pidQueryError ? `PID lookup: ${pidQueryError}. ` : ""}No overlay query was run.`;
        return;
      }
      parcel = addressMatches[0];
      parcelMatchMethod = "exact normalized parcel address";
    }

    const parcelAttributes = parcel.attributes || {};
    const parcelGeometry = { ...parcel.geometry, spatialReference: { wkid: 4326 } };
    const parcelPid = firstTasAttribute(parcelAttributes, ["PID"]);
    const volume = firstTasAttribute(parcelAttributes, ["VOLUME"]);
    const folio = firstTasAttribute(parcelAttributes, ["FOLIO"]);
    const lpi = firstTasAttribute(parcelAttributes, ["LPI"]);
    const tenure = firstTasAttribute(parcelAttributes, ["TENURE_TY"]);
    const area = Number(firstTasAttribute(parcelAttributes, ["COMP_AREA", "MEAS_AREA"]));
    const parcelReference = [
      parcelPid ? `PID ${parcelPid}` : "",
      volume && folio ? `Volume/Folio ${volume}/${folio}` : "",
      lpi ? `LPI ${lpi}` : "",
      Number.isFinite(area) && area > 0 ? `${area.toLocaleString("en-AU")} m²` : "",
      tenure
    ].filter(Boolean).join("; ");
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value) {
      lotField.value = `${parcelPid ? `PID ${parcelPid}` : "LIST cadastral parcel"}${volume && folio ? `; Volume/Folio ${volume}/${folio}` : ""}`;
    }

    const planningBase = `${serviceRoot}/Public/PlanningOnline/MapServer`;
    const infrastructureBase = `${serviceRoot}/Public/Infrastructure/MapServer`;
    const definitions = [
      { key: "tpsZone", label: "Tasmanian Planning Scheme zone", url: `${planningBase}/13`, detailFields: ["ZONE", "LPS", "ZONE_ABB"] },
      { key: "tpsCode", label: "Tasmanian Planning Scheme code overlay", url: `${planningBase}/14`, detailFields: ["CODE", "OV_NAME", "OV_ABB", "LPS"] },
      { key: "tpsGeneral", label: "Tasmanian Planning Scheme general overlay", url: `${planningBase}/15`, detailFields: ["OV_NAME", "OV_TYPE", "OV_ABB", "LPS"] },
      { key: "kingboroughInterimZone", label: "Kingborough Interim Planning Scheme zone", url: `${planningBase}/4`, detailFields: ["ZONE", "PLANSCHEME"] },
      { key: "kingboroughInterimOverlay", label: "Kingborough Interim Planning Scheme overlay", url: `${planningBase}/3`, detailFields: ["O_NAME", "CLASS", "PLANSCHEME"] },
      { key: "heritage", label: "Tasmanian Heritage Register mapping", url: `${serviceRoot}/HT/HT_Public/MapServer/0`, detailFields: ["THR_NAME", "REG_STATUS", "LOC_ADD"] },
      { key: "naturalValues", label: "Threatened Native Vegetation Communities 2025", url: `${serviceRoot}/Public/NaturalEnvironmentV2/MapServer/12`, detailFields: ["SCHED_NAME", "SCHED_ID"] },
      { key: "tasWaterFlood", label: "TasWater Flood Inundation Summary", url: `${infrastructureBase}/6`, detailFields: ["WATERCOURS", "DAM", "FILE_REFER"] },
      { key: "waterServicedLand", label: "TasWater water serviced land", url: `${infrastructureBase}/1`, detailFields: ["SERVICETYPE"] },
      { key: "sewerServicedLand", label: "TasWater sewer serviced land", url: `${infrastructureBase}/0`, detailFields: ["SERVICETYPE"] },
      { key: "waterMain", label: "TasWater water main", url: `${infrastructureBase}/4`, detailFields: ["D_SUBTYPEC", "MATERIAL", "D_DIAMETER"] },
      { key: "sewerMain", label: "TasWater sewer main", url: `${infrastructureBase}/5`, detailFields: ["D_SUBTYPEC", "MATERIAL", "D_DIAMETER"] },
      { key: "gasDeclaredCorridor", label: "Tas Gas declared pipeline planning corridor", url: `${infrastructureBase}/46`, detailFields: ["NETWORK", "DESCRIPTION", "CORRIDOR_W"] },
      { key: "gasEasement", label: "Tasmanian Gas Pipeline easement", url: `${infrastructureBase}/48`, detailFields: ["LAYER", "VERSION", "DATE_"] },
      { key: "gasPlanningCorridor", label: "Gas pipeline planning corridor", url: `${infrastructureBase}/49`, detailFields: ["PLAN_COR_N"] },
      { key: "tasNetworksTransmission", label: "TasNetworks transmission line", url: `${infrastructureBase}/61`, detailFields: ["LINE_NAME"] },
      { key: "tasNetworksHighVoltage", label: "TasNetworks high-voltage conductor", url: `${infrastructureBase}/64`, detailFields: ["FEATURE_TYPE"] }
    ];
    const [layerResults, floodQuery] = await Promise.all([
      queryTasLayers(definitions, parcelGeometry),
      queryTasFloodRaster(parcelGeometry, serviceRoot)
        .then((results) => ({ results }))
        .catch((error) => ({ error: error.message || String(error) }))
    ]);
    const electricityResults = await queryNationalElectricityAssets(parcelGeometry, 4326);
    const electricityHits = electricityResults.filter((result) => result.features.length);
    const electricityErrors = electricityResults.filter((result) => result.error || result.exceededTransferLimit);
    const resultsByKey = new Map(layerResults.map((result) => [result.key, result]));
    const resultFor = (key) => resultsByKey.get(key);
    const hitsFor = (keys) => keys.flatMap((key) => {
      const result = resultFor(key);
      return result?.features?.length ? [result] : [];
    });
    const errorsFor = (keys) => keys
      .map((key) => resultFor(key))
      .filter((result) => result?.error);
    const currentPlanningKeys = ["tpsZone", "tpsCode", "tpsGeneral"];
    const planningKeys = [...currentPlanningKeys, "kingboroughInterimZone", "kingboroughInterimOverlay"];
    const planningHits = hitsFor(currentPlanningKeys);
    const planningErrors = errorsFor(planningKeys);
    const codeOverlayFeatures = [
      ...(resultFor("tpsCode")?.features || []),
      ...(resultFor("tpsGeneral")?.features || [])
    ];
    const localHeritageOverlays = codeOverlayFeatures.filter((feature) => {
      const attributes = feature.attributes || {};
      return /heritage|archaeolog/i.test([
        attributes.CODE, attributes.OV_NAME, attributes.OV_TYPE, attributes.CLASS
      ].filter(Boolean).join(" "));
    });
    const heritageFeatures = resultFor("heritage")?.features || [];
    const heritageErrors = errorsFor(["heritage", "tpsCode", "tpsGeneral"]);
    const heritageHits = heritageFeatures.length > 0 || localHeritageOverlays.length > 0;
    const naturalResult = resultFor("naturalValues");
    const naturalErrors = errorsFor(["naturalValues"]);
    const floodSummaryHits = hitsFor(["tasWaterFlood"]);
    const floodErrors = errorsFor(["tasWaterFlood"]);
    const rasterResults = floodQuery.results || [];
    const rasterDescriptions = [10, 11].map((layerId) => {
      const result = rasterResults.find((item) => Number(item.layerId) === layerId);
      const value = firstTasAttribute(result?.attributes, ["Pixel Value", "Value"]);
      if (!result) return `${layerId === 10 ? "1% AEP riverine" : "1% AEP overland"}: no raster result`;
      if (!value || /^nodata$/i.test(String(value))) {
        return `${layerId === 10 ? "1% AEP riverine" : "1% AEP overland"}: NoData`;
      }
      return `${layerId === 10 ? "1% AEP riverine" : "1% AEP overland"}: pixel value ${value}`;
    });
    const rasterValueHits = rasterResults.filter((result) => {
      const value = firstTasAttribute(result.attributes, ["Pixel Value", "Value"]);
      return value && !/^nodata$/i.test(String(value));
    });
    const utilityKeys = [
      "waterServicedLand", "sewerServicedLand", "waterMain", "sewerMain",
      "gasDeclaredCorridor", "gasEasement", "gasPlanningCorridor",
      "tasNetworksTransmission", "tasNetworksHighVoltage"
    ];
    const utilityHits = hitsFor(utilityKeys);
    const utilityErrors = errorsFor(utilityKeys);
    const serviceCoverageKeys = ["waterServicedLand", "sewerServicedLand"];
    const mappedInfrastructureKeys = utilityKeys.filter((key) => !serviceCoverageKeys.includes(key));
    const mappedInfrastructureHits = hitsFor(mappedInfrastructureKeys);

    const updateRow = (category, status, action) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(row.querySelector(".matrix-status"), status);
      row.cells[2].textContent = action;
    };

    const planningSummary = summarizeTasLayers(planningHits);
    const interimSummary = summarizeTasLayers(hitsFor(["kingboroughInterimZone", "kingboroughInterimOverlay"]));
    const planningAction = [
      planningSummary.length ? `Current scheme mapping: ${planningSummary.join("; ")}` : "No feature was returned in the selected current Tasmanian Planning Scheme layers",
      interimSummary.length ? `Kingborough interim mapping: ${interimSummary.join("; ")}` : "",
      planningErrors.length ? `Unavailable layers: ${summarizeTasErrors(planningErrors).join("; ")}` : "",
      "Verify the legally applicable zone, code/overlay controls, permitted use, density and subdivision requirements with the relevant council; no mapped hit is not a planning clearance"
    ].filter(Boolean).join(". ") + ".";
    const currentOverlayHits = hitsFor(["tpsCode", "tpsGeneral"]);
    const planningStatus = planningErrors.length
      ? (planningHits.length ? "PARTIAL — MAPPED PLANNING" : "CHECK UNAVAILABLE")
      : (currentOverlayHits.length ? "FLAG — MAPPED OVERLAY" : (resultFor("tpsZone")?.features?.length ? "PROVISIONAL — ZONE MAPPED" : "NO MAPPED HIT — VERIFY"));
    updateRow("Planning Zone", planningStatus, planningAction);
    updateRow(
      "Zoning Development Potential",
      planningErrors.length ? "PARTIAL — VERIFY WITH COUNCIL" : (planningHits.length ? "VERIFY — SCHEME CONTROLS" : "VERIFY ON PORTAL"),
      `${planningAction} The live check does not assess planning permit history or development feasibility.`
    );

    const heritageDescriptions = [
      ...summarizeTasLayers(heritageFeatures.length ? [{
        label: "Tasmanian Heritage Register mapping",
        features: heritageFeatures,
        detailFields: ["THR_NAME", "REG_STATUS", "LOC_ADD"]
      }] : []),
      ...summarizeTasLayers(localHeritageOverlays.length ? [{
        label: "Planning-scheme heritage/archaeology overlay",
        features: localHeritageOverlays,
        detailFields: ["CODE", "OV_NAME", "OV_TYPE", "CLASS"]
      }] : [])
    ];
    const heritageAction = [
      heritageDescriptions.length ? heritageDescriptions.join("; ") : "No selected state-register or planning-scheme heritage feature was returned",
      heritageErrors.length ? `Unavailable layers: ${summarizeTasErrors(heritageErrors).join("; ")}` : "",
      "The register map is a spatial representation, not formal confirmation; also check local council heritage controls and request a certificate where needed"
    ].filter(Boolean).join(". ") + ".";
    updateRow(
      "Heritage / Character",
      heritageErrors.length ? (heritageHits ? "PARTIAL — MAPPED HERITAGE" : "CHECK UNAVAILABLE — VERIFY") : (heritageHits ? "FLAG — MAPPED HERITAGE" : "NO MAPPED HIT — VERIFY"),
      heritageAction
    );

    const tasWaterFloodSummary = summarizeTasLayers(floodSummaryHits);
    const floodAction = [
      floodQuery.error
        ? `1% AEP raster query unavailable: ${floodQuery.error}`
        : `LIST 1% AEP raster identify: ${rasterDescriptions.join("; ")}`,
      tasWaterFloodSummary.length ? `Additional TasWater mapping: ${tasWaterFloodSummary.join("; ")}` : "No TasWater Flood Inundation Summary feature returned",
      floodErrors.length ? `Unavailable layers: ${summarizeTasErrors(floodErrors).join("; ")}` : "",
      "Raster NoData or no feature is not a flood clearance; interpret any pixel value using the official legend and obtain current council/site-specific flood and overland-flow information"
    ].filter(Boolean).join(". ") + ".";
    const floodHasMapping = rasterValueHits.length > 0 || floodSummaryHits.length > 0;
    const floodHasErrors = Boolean(floodQuery.error) || floodErrors.length > 0;
    updateRow(
      "Flood / Overland Flow",
      floodHasErrors
        ? (floodHasMapping ? "PARTIAL — MAPPED VALUE" : "CHECK UNAVAILABLE — NOT CLEAR")
        : (floodHasMapping ? "MAPPED VALUE — VERIFY" : "NO DATA — NOT FLOOD CLEAR"),
      floodAction
    );

    const naturalHits = naturalResult?.features || [];
    const naturalDescriptions = summarizeTasLayers(naturalHits.length ? [naturalResult] : []);
    updateRow(
      "Environmental / Natural Values",
      naturalErrors.length ? (naturalHits.length ? "PARTIAL — MAPPED VALUE" : "CHECK UNAVAILABLE") : (naturalHits.length ? "FLAG — MAPPED NATURAL VALUE" : "NO MAPPED HIT — VERIFY"),
      `${naturalErrors.length ? `Unavailable layer: ${summarizeTasErrors(naturalErrors).join("; ")}. ` : ""}${naturalDescriptions.length ? naturalDescriptions.join("; ") : "No threatened native vegetation community feature was returned in the selected layer"}. This is a screening layer only, not a site survey or environmental clearance; verify other natural values and approval requirements with the relevant authority.`
    );

    const utilityDescriptions = [
      ...summarizeTasLayers(utilityHits),
      ...electricityHits.map((result) => `${result.label}: ${result.features.length} mapped feature${result.features.length === 1 ? "" : "s"}`)
    ];
    const combinedUtilityErrors = [...utilityErrors, ...electricityErrors];
    updateRow(
      "Utilities / Easements",
      combinedUtilityErrors.length
        ? (utilityHits.length || electricityHits.length ? "PARTIAL — MAPPED INFRASTRUCTURE" : "CHECK UNAVAILABLE — TITLE REQUIRED")
        : (mappedInfrastructureHits.length || electricityHits.length ? "MAPPED INFRASTRUCTURE — TITLE VERIFY" : (utilityHits.length ? "SERVICE AREA MAPPED — TITLE REQUIRED" : "NO MAPPED HIT — TITLE REQUIRED")),
      `${utilityDescriptions.length ? utilityDescriptions.join("; ") : "No feature returned in the selected TasWater, TasGas, TasNetworks or national electricity layers"}. Water/sewer serviced land indicates mapped service coverage, not an easement; mapped pipes, lines and corridors do not establish registered rights. Confirm the current title, easements and asset details with Land Tasmania, the relevant utility and council${combinedUtilityErrors.length ? `. Unavailable layers: ${summarizeTasErrors(utilityErrors).join("; ")}${electricityErrors.length ? `; ${electricityErrors.map((result) => result.error || `${result.label} result truncated`).join("; ")}` : ""}` : ""}.`
    );

    updateRow(
      "Bushfire Risk",
      "VERIFY — NO LIVE LAYER",
      "Bushfire-prone area mapping was not queried. Check current Tasmanian planning/building controls and Tasmania Fire Service information for the exact parcel; obtain site-specific advice where indicated."
    );
    updateRow(
      "Airport / Flight Path",
      "VERIFY — NO TAS AIRPORT/ANEF SERVICE",
      "The checked LIST layers do not expose parcel-level airport-environs/ANEF or low-altitude flight-path mapping. Check Airservices WebTrak and the applicable airport operator/council sources."
    );

    const schoolCard = Array.from(suburbGrid.children).find((card) =>
      card.querySelector("strong")?.textContent === "School Catchments"
    );
    if (schoolCard) {
      schoolCard.querySelector("p").textContent = "Verify current intake areas and enrolment directly with DECYP. The available 2024 LIST DoE School Intake Areas layer is marked for DoE use only and was not queried; intake boundaries do not guarantee a place.";
    }

    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = "Tasmania parcel connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        `${parcelReference || "Private cadastral parcel matched"}; matched by ${parcelMatchMethod}.`,
        floodHasMapping ? "Flood mapping returned a raster value or TasWater feature; interpretation and council confirmation remain necessary." : "No flood raster value returned; flood risk is not cleared.",
        heritageHits ? "Heritage/register or planning-scheme mapping intersects." : "No selected heritage feature returned; local verification remains required.",
        naturalHits.length ? "Threatened native vegetation mapping intersects." : "No selected threatened-vegetation feature returned.",
        `School intake, bushfire, title/easements and local planning confirmation remain to be verified${electricityHits.length ? "; national electricity infrastructure was mapped" : "; no national electricity feature hit returned"}.`
      ].join(" ");
    }

    const partialData = layerResults.some((result) => result.error) || Boolean(floodQuery.error);
    liveCheckTitle.textContent = [
      "TAS PARCEL MATCHED",
      currentOverlayHits.length ? "PLANNING OVERLAY MAPPED" : (resultFor("tpsZone")?.features?.length ? "ZONE MAPPED — VERIFY" : "PLANNING: VERIFY"),
      floodHasMapping ? "FLOOD MAPPING RETURNED" : "FLOOD: NOT CLEARED",
      heritageHits ? "HERITAGE MAPPING RETURNED" : "HERITAGE: VERIFY",
      naturalHits.length ? "NATURAL VALUE MAPPED" : "",
      partialData ? "PARTIAL DATA" : ""
    ].filter(Boolean).join(" · ");
    liveCheckDetail.textContent = [
      `${addressAttributes.ADDRESS || report.address}. ${parcelReference || "Private cadastral parcel matched"}; matched by ${parcelMatchMethod}.`,
      pidQueryError ? `PID lookup unavailable; exact normalized parcel address was used instead (${pidQueryError}).` : "",
      "LIST cadastral data is not a current title search.",
      `Flood NoData is not a clearance; verify flood, bushfire, school intake, local planning controls, heritage status, title/easements and approvals with the responsible authorities. ${electricityHits.length ? `National electricity screen: ${electricityHits.map((result) => `${result.label} (${result.features.length})`).join("; ")}.` : "No national electricity line/substation hit returned; local utilities and title easements remain unchecked."}`
    ].filter(Boolean).join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "Tasmania live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the exact address and parcel with Land Tasmania and the relevant council.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}


