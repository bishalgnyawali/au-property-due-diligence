async function fetchActArcgisJson(url, parameters, label) {
  const queryString = new URLSearchParams(parameters).toString();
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

async function queryActFeatureLayer(layerUrl, parameters, label) {
  const data = await fetchActArcgisJson(`${layerUrl}/query`, {
    outFields: "*",
    returnGeometry: "false",
    f: "json",
    ...parameters
  }, label);
  if (!Array.isArray(data.features)) throw new Error(`${label} query returned no feature list`);
  return data;
}

async function queryActLayers(definitions, geometry) {
  return Promise.all(definitions.map(async (definition) => {
    try {
      const data = await queryActFeatureLayer(definition.url, {
        geometry: JSON.stringify(geometry),
        geometryType: "esriGeometryPolygon",
        inSR: "7855",
        outSR: "7855",
        spatialRel: "esriSpatialRelIntersects",
        outFields: definition.outFields || "*",
        resultRecordCount: "100",
        returnGeometry: "false"
      }, definition.label);
      return {
        ...definition,
        features: data.features,
        exceededTransferLimit: Boolean(data.exceededTransferLimit)
      };
    } catch (error) {
      return { ...definition, error: error.message || String(error) };
    }
  }));
}


function normalizeActText(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeActUnitNumber(value) {
  const normalized = String(value === null || value === undefined ? "" : value)
    .toUpperCase()
    .replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*/i, "")
    .replace(/[^A-Z0-9]/g, "");
  return /^\d+$/.test(normalized) ? String(Number(normalized)) : normalized;
}

function actAddressUnitNumbers(attributes) {
  return [...new Set([attributes.UNIT_TITLE, attributes.DOOR_NO]
    .map((value) => value === null || value === undefined ? "" : String(value).trim())
    .filter(Boolean))];
}

function normalizeActStreetType(value) {
  const type = String(value || "").toUpperCase().replace(/\./g, "").trim();
  return actStreetTypeAliases[type] || type;
}

function parseActStreet(value) {
  const parts = String(value || "").replace(/\./g, "").split(/\s+/).filter(Boolean);
  const type = normalizeActStreetType(parts[parts.length - 1]);
  const hasStreetType = actCanonicalStreetTypes.has(type);
  return {
    streetName: (hasStreetType ? parts.slice(0, -1) : parts).join(" ").trim(),
    streetType: hasStreetType ? type : ""
  };
}

function parseActAddress(address) {
  let normalized = cleanReportAddress(address).replace(/\s+/g, " ").trim();
  const postcodeMatch = normalized.match(/\b(\d{4})\s*$/);
  if (postcodeMatch) {
    normalized = normalized.slice(0, postcodeMatch.index).replace(/[,\s]+$/, "");
  }
  let stateCode = "";
  const stateMatch = normalized.match(/(?:,\s*|\s+)(NSW|NEW SOUTH WALES|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)\s*$/i);
  if (stateMatch) {
    stateCode = /^(?:ACT|AUSTRALIAN CAPITAL TERRITORY)$/i.test(stateMatch[1]) ? "ACT" : "OTHER";
    normalized = normalized.slice(0, stateMatch.index).replace(/[,\s]+$/, "");
  }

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

  const slashUnit = streetPart.match(/^(?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*)?([A-Z0-9-]+)\s*\/\s*(\d+[A-Z]?(?:-\d+[A-Z]?)?)\s+(.+)$/i);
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

  const streetMatch = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (!streetMatch || !locality) return null;
  const street = parseActStreet(streetMatch[2]);
  if (!street.streetName) return null;

  return {
    number: streetMatch[1],
    ...street,
    locality,
    postcode: postcodeMatch?.[1] || "",
    stateCode,
    unitNumber
  };
}

function actLocalityMatches(locality, attributes) {
  const normalizedLocality = normalizeActText(locality);
  const division = normalizeActText(attributes.DIVISION);
  const district = normalizeActText(attributes.DISTRICT);
  return normalizedLocality === division
    || normalizedLocality === district
    || (division === "CITY" && ["CANBERRA", "CANBERRACITY", "CIVIC"].includes(normalizedLocality));
}

function actAddressFeatureMatches(feature, parsedAddress) {
  const attributes = feature.attributes || {};
  const addressUnitNumbers = actAddressUnitNumbers(attributes)
    .map(normalizeActUnitNumber)
    .filter(Boolean);
  const isUnitAddress = normalizeActText(attributes.SUBADDTYPE) === "UNIT"
    || addressUnitNumbers.length > 0
    || Boolean(normalizeActText(attributes.UNITPLAN_NO));
  const unitMatches = parsedAddress.unitNumber
    ? isUnitAddress
      && addressUnitNumbers.includes(normalizeActUnitNumber(parsedAddress.unitNumber))
    : !isUnitAddress;
  const point = feature.geometry || {};
  return normalizeActText(attributes.STREET_NUMBER) === normalizeActText(parsedAddress.number)
    && normalizeActText(attributes.STREET_NAME) === normalizeActText(parsedAddress.streetName)
    && (!parsedAddress.streetType || normalizeActStreetType(attributes.STREET_TYPE) === parsedAddress.streetType)
    && actLocalityMatches(parsedAddress.locality, attributes)
    && unitMatches
    && point.x !== null
    && point.x !== undefined
    && point.y !== null
    && point.y !== undefined
    && Number.isFinite(Number(point.x))
    && Number.isFinite(Number(point.y));
}

function firstActAttribute(attributes, names) {
  for (const name of names) {
    const key = Object.keys(attributes || {}).find((attribute) =>
      attribute.toLowerCase() === name.toLowerCase()
    );
    if (key && attributes[key] !== null && attributes[key] !== "") return attributes[key];
  }
  return "";
}

const actStreetTypeAliases = {
  ALY: "ALLEY", AV: "AVENUE", AVE: "AVENUE", BLVD: "BOULEVARD", BVD: "BOULEVARD",
  CCT: "CIRCUIT", CIR: "CIRCUIT", CL: "CLOSE", CR: "CRESCENT", CRES: "CRESCENT",
  CT: "COURT", DR: "DRIVE", ESP: "ESPLANADE", GDNS: "GARDENS", GR: "GROVE",
  HWY: "HIGHWAY", LN: "LANE", PDE: "PARADE", PL: "PLACE", PROM: "PROMENADE",
  RD: "ROAD", RSE: "RISE", SQ: "SQUARE", ST: "STREET", TCE: "TERRACE",
  TRK: "TRACK", TRL: "TRAIL", WY: "WAY"
};
const actCanonicalStreetTypes = new Set(Object.values(actStreetTypeAliases));


async function runLiveACTChecks(report) {
  if (report.state !== "ACT") {
    liveCheckDetail.textContent = "Live Australian Capital Territory parcel checks are not available for this jurisdiction.";
    liveCheckButton.disabled = true;
    return;
  }

  const parsedAddress = parseActAddress(report.address);
  if (!parsedAddress || parsedAddress.stateCode === "OTHER") {
    liveCheckTitle.textContent = "ACT address format not recognized";
    liveCheckDetail.textContent = "Enter an ACT street address and Division/locality (for example, '6/23 Pigdon Place, Belconnen, ACT 2617'). No parcel or overlay query was run.";
    return;
  }

  liveCheckButton.disabled = true;
  liveCheckTitle.textContent = "Running ACT address, parcel and mapping checks";
  liveCheckDetail.textContent = "Matching one exact ACTmapi address to a current block or registered unit geometry before querying selected Territory Plan and risk layers.";

  try {
    const escapeSql = (value) => String(value || "").replace(/'/g, "''");
    const addressWhere = [
      `STREET_NUMBER = '${escapeSql(parsedAddress.number)}'`,
      `STREET_NAME = '${escapeSql(parsedAddress.streetName)}'`,
      parsedAddress.streetType ? `STREET_TYPE = '${escapeSql(parsedAddress.streetType)}'` : ""
    ].filter(Boolean).join(" AND ");
    const addressLayer = `${actMapServicesRoot}/ACTGOV_ADDRESSES/FeatureServer/0`;
    const addressData = await queryActFeatureLayer(addressLayer, {
      where: addressWhere,
      outFields: "OBJECTID,DISTRICT,DIVISION,SECTION,BLOCK,BUILDING_NAME,BUILDING_NO,DOOR_NO,UNIT_TITLE,UNIT_CLASS,UNITPLAN_NO,STREET_NUMBER,STREET_NAME,STREET_TYPE,VOLUME_FOLIO,SUBADDTYPE,BLOCK_KEY",
      returnGeometry: "true",
      outSR: "7855",
      resultRecordCount: "500"
    }, "ACT address service");
    if (addressData.exceededTransferLimit) {
      liveCheckTitle.textContent = "ACT address search is too broad";
      liveCheckDetail.textContent = `ACTmapi returned more than 500 candidates for "${parsedAddress.number} ${parsedAddress.streetName}". Add the full street type or confirm the Division/locality. No block or overlay query was run.`;
      return;
    }

    const addressMatches = addressData.features.filter((feature) =>
      actAddressFeatureMatches(feature, parsedAddress)
    );
    if (addressMatches.length !== 1) {
      liveCheckTitle.textContent = addressMatches.length
        ? "ACT address match is ambiguous"
        : "ACT address match not confirmed";
      liveCheckDetail.textContent = addressMatches.length
        ? `ACTmapi returned ${addressMatches.length} exact address records for "${report.address}". Include the unit number if applicable and confirm the Division/locality before running parcel or overlay checks.`
        : `ACTmapi did not return one exact street number, street, locality${parsedAddress.unitNumber ? " and unit" : ""} match for "${report.address}". Its address layer has no postcode field, so the postcode in your input is not used to confirm the match; the street, locality and unit identifiers must match. No block or overlay query was run.`;
      return;
    }

    const addressFeature = addressMatches[0];
    const addressAttributes = addressFeature.attributes || {};
    const addressUnitNumberValues = [...new Set([
      parsedAddress.unitNumber,
      ...actAddressUnitNumbers(addressAttributes)
    ].filter(Boolean))];
    const normalizedAddressUnitNumbers = new Set(
      addressUnitNumberValues.map(normalizeActUnitNumber).filter(Boolean)
    );
    const blockKey = Number(firstActAttribute(addressAttributes, ["BLOCK_KEY"]));
    if (!Number.isSafeInteger(blockKey) || blockKey <= 0) {
      liveCheckTitle.textContent = "ACT cadastral block not confirmed";
      liveCheckDetail.textContent = "The exact ACTmapi address matched, but it did not include a usable block key. No block geometry or overlay query was run.";
      return;
    }

    const blockLayer = `${actMapServicesRoot}/ACTGOV_BLOCK_5_view/FeatureServer/0`;
    const blockData = await queryActFeatureLayer(blockLayer, {
      where: `BLOCK_KEY = ${blockKey}`,
      outFields: "OBJECTID,BLOCK_KEY,BLOCK_NUMBER,SECTION_NUMBER,DIVISION_NAME,DISTRICT_NAME,DEPOSITED_PLAN_NO,AP_NUMBER,PLAN_NUMBERS,CURRENT_LIFECYCLE_STAGE,BLOCK_DERIVED_AREA,BLOCK_LEASED_AREA,VOLUME_FOLIO,LAND_USE_POLICY_ZONES,OVERLAY_PROVISION_ZONES",
      returnGeometry: "true",
      outSR: "7855",
      resultRecordCount: "20"
    }, "ACT current block service");
    const blockMatches = blockData.features.filter((feature) => {
      const attributes = feature.attributes || {};
      const lifecycleStage = normalizeActText(firstActAttribute(attributes, ["CURRENT_LIFECYCLE_STAGE"]));
      return Number(firstActAttribute(attributes, ["BLOCK_KEY"])) === blockKey
        && Number(firstActAttribute(attributes, ["BLOCK_NUMBER"])) === Number(addressAttributes.BLOCK)
        && Number(firstActAttribute(attributes, ["SECTION_NUMBER"])) === Number(addressAttributes.SECTION)
        && normalizeActText(firstActAttribute(attributes, ["DIVISION_NAME"])) === normalizeActText(addressAttributes.DIVISION)
        && ["REGISTERED", "APPROVED", "OCCUPIED"].includes(lifecycleStage)
        && feature.geometry?.rings?.length;
    });
    if (blockData.exceededTransferLimit || blockMatches.length !== 1) {
      liveCheckTitle.textContent = blockMatches.length
        ? "ACT cadastral block match is ambiguous"
        : "ACT cadastral block not confirmed";
      liveCheckDetail.textContent = "The exact ACTmapi address matched, but one current block geometry could not be confirmed by block key, Division, section and block number. No overlay query was run.";
      return;
    }

    const blockFeature = blockMatches[0];
    const blockAttributes = blockFeature.attributes || {};
    let propertyGeometryFeature = blockFeature;
    let unitAttributes = null;
    let unitGeometryIssue = "";
    if (parsedAddress.unitNumber) {
      const unitLayer = `${actMapServicesRoot}/ACTGOV_UNIT/FeatureServer/0`;
      const unitNumberVariants = [...new Set(addressUnitNumberValues.flatMap((unitNumber) => [
        unitNumber,
        normalizeActUnitNumber(unitNumber)
      ]).filter(Boolean))];
      const unitNumberWhere = unitNumberVariants
        .map((unitNumber) => `UNIT_NUMBER = '${escapeSql(unitNumber)}'`)
        .join(" OR ");
      let unitData = null;
      try {
        unitData = await queryActFeatureLayer(unitLayer, {
          where: `BLOCK_KEY = ${blockKey} AND (${unitNumberWhere})`,
          outFields: "OBJECTID,UNIT_NUMBER,UNIT_PLAN_NO,UNIT_ADDRESS,BLOCK_KEY,BLOCK,SECTION,DIVISION_NAME,DISTRICT_NAME,CURRENT_LIFECYCLE_STAGE,UNIT_CLASS,Shape__Area",
          returnGeometry: "true",
          outSR: "7855",
          resultRecordCount: "500"
        }, "ACT unit plan service");
      } catch (error) {
        unitGeometryIssue = `ACTmapi unit geometry lookup failed: ${error.message}`;
      }
      if (unitData) {
        const unitMatches = unitData.features.filter((feature) => {
          const attributes = feature.attributes || {};
          const unitAddress = parseActAddress(firstActAttribute(attributes, ["UNIT_ADDRESS"]));
          const addressUnitPlan = normalizeActText(firstActAttribute(addressAttributes, ["UNITPLAN_NO"]));
          const featureUnitPlan = normalizeActText(firstActAttribute(attributes, ["UNIT_PLAN_NO"]));
          return Number(firstActAttribute(attributes, ["BLOCK_KEY"])) === blockKey
            && normalizedAddressUnitNumbers.has(normalizeActUnitNumber(firstActAttribute(attributes, ["UNIT_NUMBER"])))
            && (!addressUnitPlan || featureUnitPlan === addressUnitPlan)
            && unitAddress
            && normalizedAddressUnitNumbers.has(normalizeActUnitNumber(unitAddress.unitNumber))
            && normalizeActText(unitAddress.number) === normalizeActText(addressAttributes.STREET_NUMBER)
            && normalizeActText(unitAddress.streetName) === normalizeActText(addressAttributes.STREET_NAME)
            && normalizeActStreetType(unitAddress.streetType) === normalizeActStreetType(addressAttributes.STREET_TYPE)
            && actLocalityMatches(unitAddress.locality, {
              DIVISION: firstActAttribute(attributes, ["DIVISION_NAME"]),
              DISTRICT: firstActAttribute(attributes, ["DISTRICT_NAME"])
            })
            && normalizeActText(firstActAttribute(attributes, ["CURRENT_LIFECYCLE_STAGE"])) === "REGISTERED"
            && feature.geometry?.rings?.length;
        });
        if (unitData.exceededTransferLimit || unitMatches.length !== 1) {
          unitGeometryIssue = unitData.exceededTransferLimit
            ? "ACTmapi truncated the unit-footprint results, so a unique registered unit geometry could not be confirmed."
            : unitMatches.length
              ? "ACTmapi returned multiple registered unit geometries matching this address."
              : "ACTmapi did not return a registered unit geometry matching this address and unit plan.";
        } else {
          propertyGeometryFeature = unitMatches[0];
          unitAttributes = propertyGeometryFeature.attributes || {};
        }
      }
    }
    const blockContextOnly = Boolean(parsedAddress.unitNumber && !unitAttributes);

    const propertyGeometry = {
      ...propertyGeometryFeature.geometry,
      spatialReference: { wkid: 7855 }
    };
    const blockNumber = firstActAttribute(blockAttributes, ["BLOCK_NUMBER"]);
    const sectionNumber = firstActAttribute(blockAttributes, ["SECTION_NUMBER"]);
    const divisionName = String(firstActAttribute(blockAttributes, ["DIVISION_NAME"]) || addressAttributes.DIVISION).trim();
    const blockArea = Number(firstActAttribute(blockAttributes, ["BLOCK_DERIVED_AREA"]));
    const unitArea = Number(firstActAttribute(unitAttributes, ["Shape__Area"]));
    const depositedPlan = firstActAttribute(blockAttributes, ["DEPOSITED_PLAN_NO"]);
    const unitPlan = firstActAttribute(unitAttributes, ["UNIT_PLAN_NO"]) || firstActAttribute(addressAttributes, ["UNITPLAN_NO"]);
    const blockStage = firstActAttribute(blockAttributes, ["CURRENT_LIFECYCLE_STAGE"]);
    const unitStage = firstActAttribute(unitAttributes, ["CURRENT_LIFECYCLE_STAGE"]);
    const blockReference = [
      `Block ${blockNumber || addressAttributes.BLOCK}`,
      `Section ${sectionNumber || addressAttributes.SECTION}`,
      divisionName,
      depositedPlan ? `Deposited Plan ${depositedPlan}` : "",
      Number.isFinite(blockArea) && blockArea > 0 ? `${blockArea.toLocaleString("en-AU")} m² mapped block area` : "",
      blockStage ? `block stage ${blockStage}` : "",
      firstActAttribute(blockAttributes, ["VOLUME_FOLIO"])
        ? `ACTmapi Volume/Folio ${firstActAttribute(blockAttributes, ["VOLUME_FOLIO"])}`
        : ""
    ].filter(Boolean).join("; ");
    const addressUnitTitle = firstActAttribute(addressAttributes, ["UNIT_TITLE"]);
    const addressUnitCrossReference = addressUnitTitle
      && normalizeActUnitNumber(addressUnitTitle) !== normalizeActUnitNumber(parsedAddress.unitNumber)
      ? `ACTmapi door ${parsedAddress.unitNumber} / Unit Title ${addressUnitTitle}`
      : "";
    const addressUnitLabel = addressUnitCrossReference || `Unit ${parsedAddress.unitNumber}`;
    const unitReference = parsedAddress.unitNumber
      ? unitAttributes
        ? [
            `Unit ${firstActAttribute(unitAttributes, ["UNIT_NUMBER"])}`,
            addressUnitCrossReference,
            unitPlan ? `Unit Plan ${unitPlan}` : "",
            firstActAttribute(unitAttributes, ["UNIT_CLASS"]) ? `class ${firstActAttribute(unitAttributes, ["UNIT_CLASS"])}` : "",
            unitStage ? `unit stage ${unitStage}` : "",
            Number.isFinite(unitArea) && unitArea > 0 ? `${unitArea.toLocaleString("en-AU", { maximumFractionDigits: 1 })} m² mapped unit area` : ""
          ].filter(Boolean).join("; ")
        : [
            `${addressUnitLabel} address record only`,
            unitPlan ? `Unit Plan ${unitPlan}` : "registered unit geometry not confirmed"
          ].filter(Boolean).join("; ")
      : "";
    const propertyReference = unitReference ? `${unitReference}; ${blockReference}` : blockReference;
    const addressStreet = [
      `${parsedAddress.unitNumber ? `${parsedAddress.unitNumber}/` : ""}${addressAttributes.STREET_NUMBER}`,
      addressAttributes.STREET_NAME,
      normalizeActStreetType(addressAttributes.STREET_TYPE)
    ].filter(Boolean).join(" ");
    const matchedAddressText = `${addressStreet}, ${divisionName}, ACT`;
    const lotField = document.querySelector(".investor-notes input");
    if (lotField && !lotField.value) {
      lotField.value = `${blockContextOnly ? "BLOCK CONTEXT ONLY; " : ""}${propertyReference} (ACTmapi)`;
    }

    const layerDefinitions = [
      {
        key: "zones",
        label: "Territory Plan land-use zone",
        url: `${actMapServicesRoot}/ACTGOV_TP_LAND_USE_ZONE/FeatureServer/1`,
        outFields: "LAND_USE_ZONE_CODE_ID,LAND_USE_POLICY_DESC,CURRENT_LIFECYCLE_STAGE"
      },
      {
        key: "overlayPolygons",
        label: "Territory Plan overlay polygon",
        url: `${actMapServicesRoot}/ACTGOV_TP_OVERLAY_ZONE_POLY/FeatureServer/0`,
        outFields: "ZONE_OVERLAY_CODE_ID,OVERLAY_PROVISION_DESC,CURRENT_LIFECYCLE_STAGE"
      },
      {
        key: "overlayLines",
        label: "Territory Plan overlay line",
        url: `${actMapServicesRoot}/ACTGOV_TP_OVERLAY_ZONE_LINE/FeatureServer/0`,
        outFields: "ZONE_OVERLAY_CODE_ID,OVERLAY_PROVISION_DESC,CURRENT_LIFECYCLE_STAGE"
      },
      {
        key: "floodExtent",
        label: "ACT 1% AEP flood model extent",
        url: `${actMapServicesRoot}/ACTGOV_FLOOD_EXTENT/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "bushfireOverview",
        label: "2026 Bushfire Prone Area overview",
        url: `${actMapServicesRoot}/Bushfire_Prone_Area_Overview_2026/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "bushfireDetails",
        label: "2026 Bushfire Prone Area details",
        url: `${actMapServicesRoot}/Bushfire_Prone_Area_Details_2026/FeatureServer/0`,
        outFields: "Hazard_Category"
      },
      {
        key: "heritage",
        label: "ACT Heritage Register",
        url: `${actMapServicesRoot}/ACTGOV_Heritage_Register/FeatureServer/1`,
        outFields: "DataRestrictions,HRcategory,HRcode,HRstatus"
      },
      {
        key: "easements",
        label: "Mapped ACT easement",
        url: `${actMapServicesRoot}/ACTGOV_EASEMENTS/FeatureServer/0`,
        outFields: "PURPOSE,PURPOSE_LIFECYCLE_STAGE"
      },
      {
        key: "grasslands",
        label: "ACT grasslands",
        url: `${actMapServicesRoot}/ACTGOV_Grasslands/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "rarePlants",
        label: "ACT rare-plant habitat",
        url: `${actMapServicesRoot}/ACTGOV_Rare_Plants_Habitat/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "threatenedFauna",
        label: "ACT threatened-fauna habitat",
        url: `${actMapServicesRoot}/ACTGOV_Threatened_Fauna_Habitat/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "wetlands",
        label: "ACT important wetlands",
        url: `${actMapServicesRoot}/ACTGOV_Wetlands_ANAE/FeatureServer/0`,
        outFields: "OBJECTID"
      },
      {
        key: "woodland",
        label: "ACT potential threatened woodland",
        url: `${actMapServicesRoot}/ACTGOV_Woodland_Threatened/FeatureServer/0`,
        outFields: "OBJECTID"
      }
    ];
    const airportNoiseDefinitions = Array.from({ length: 8 }, (_, layerId) => ({
      key: `airportNoise${layerId}`,
      label: `ACT airport noise zone ${layerId === 7 ? "airport area" : String.fromCharCode(65 + layerId)}`,
      url: `${actMapServicesRoot}/Noise_Zones/FeatureServer/${layerId}`,
      outFields: "NOISE_ZONE,NOISE_DAY,NOISE_NIGHT,TP_ZONE,DESCRIPTION"
    }));
    layerDefinitions.push(
      {
        key: "airportBoundary",
        label: "ACT airport boundary",
        url: `${actMapServicesRoot}/ACTGOV_TRANSPORT_AIRPORT_POLY/FeatureServer/0`,
        outFields: "*"
      },
      {
        key: "airportFlightLine",
        label: "ACT airport safeguarding line",
        url: `${actMapServicesRoot}/ACTGOV_TRANSPORT_AIRPORT_LINE/FeatureServer/0`,
        outFields: "*"
      },
      ...airportNoiseDefinitions
    );
    const layerResults = await queryActLayers(layerDefinitions, propertyGeometry);
    const electricityResults = await queryNationalElectricityAssets(propertyGeometry, 7855);
    const electricityHits = electricityResults.filter((result) => result.features.length);
    const electricityIssues = electricityResults.filter((result) => result.error || result.exceededTransferLimit);
    const resultsByKey = new Map(layerResults.map((result) => [result.key, result]));
    const resultFor = (key) => resultsByKey.get(key);
    const hitsFor = (keys) => keys.flatMap((key) => {
      const result = resultFor(key);
      return result?.features?.length ? [result] : [];
    });
    const errorsFor = (keys) => keys.map((key) => resultFor(key)).filter((result) => result?.error);
    const truncatedFor = (keys) => keys.map((key) => resultFor(key)).filter((result) => result?.exceededTransferLimit);
    const summarizeLayer = (result, fields = []) => {
      const details = [...new Set((result.features || []).map((feature) =>
        fields.map((field) => firstActAttribute(feature.attributes, [field])).filter(Boolean).join(" — ")
      ).filter(Boolean))].slice(0, 5);
      const count = result.features?.length || 0;
      return `${result.label}${details.length ? `: ${details.join("; ")}` : ""} (${count} mapped feature${count === 1 ? "" : "s"})${result.exceededTransferLimit ? " — result truncated" : ""}`;
    };
    const issuesFor = (keys) => keys.map((key) => resultFor(key))
      .filter((result) => result?.error || result?.exceededTransferLimit)
      .map((result) => `${result.label}: ${result.error || "the service truncated the result"}`);
    const updateRow = (category, status, action) => {
      const row = riskMatrix.querySelector(`[data-category="${category}"]`);
      if (!row) return;
      setMatrixStatus(
        row.querySelector(".matrix-status"),
        blockContextOnly ? `BLOCK CONTEXT ONLY — ${status}` : status
      );
      row.cells[2].textContent = blockContextOnly
        ? `Whole-block screening only; not unit-specific. ${action}`
        : action;
    };

    const planningKeys = ["zones", "overlayPolygons", "overlayLines"];
    const planningHits = hitsFor(planningKeys);
    const planningErrors = errorsFor(planningKeys);
    const planningTruncated = truncatedFor(planningKeys);
    const zoneHits = hitsFor(["zones"]);
    const overlayHits = hitsFor(["overlayPolygons", "overlayLines"]);
    const zoneSummary = zoneHits.length
      ? zoneHits.map((result) => summarizeLayer(result, ["LAND_USE_ZONE_CODE_ID", "LAND_USE_POLICY_DESC"])).join("; ")
      : "No land-use zone feature intersected";
    const overlaySummary = overlayHits.length
      ? overlayHits.map((result) => summarizeLayer(result, ["ZONE_OVERLAY_CODE_ID", "OVERLAY_PROVISION_DESC", "CURRENT_LIFECYCLE_STAGE"])).join("; ")
      : "No Territory Plan overlay polygon or line intersected";
    const planningStatus = planningErrors.length || planningTruncated.length
      ? planningHits.length ? "PARTIAL — VERIFY TERRITORY PLAN" : "CHECK UNAVAILABLE — VERIFY TERRITORY PLAN"
      : zoneHits.length
        ? overlayHits.length ? "ZONE / OVERLAY MAPPED" : "ZONE MAPPED — VERIFY CONTROLS"
        : overlayHits.length ? "OVERLAY MAPPED — VERIFY ZONE" : "NO ZONE HIT — VERIFY";
    updateRow(
      "Planning Zone",
      planningStatus,
      `${zoneSummary}. ${overlaySummary}. Territory Plan overlay stages may include proposed controls; confirm the current zone, overlays and lease-specific development controls in ACTmapi and the Territory Plan. ACTmapi block boundaries may not align exactly with the deposited plan.${issuesFor(planningKeys).length ? ` Layer issues: ${issuesFor(planningKeys).join("; ")}.` : ""}`
    );

    const floodHits = hitsFor(["floodExtent"]);
    const floodIssues = issuesFor(["floodExtent"]);
    updateRow(
      "Flood / Overland Flow",
      floodIssues.length ? (floodHits.length ? "PARTIAL — MODEL EXTENT ONLY" : "CHECK UNAVAILABLE — NOT CLEAR") : (floodHits.length ? "1% AEP MODEL EXTENT — VERIFY" : "NO EXTENT HIT — NOT CLEAR"),
      `${floodHits.length ? summarizeLayer(floodHits[0]) : "No feature returned in the ACT 1% AEP flood-model extent layer"}. This layer identifies model coverage only; it does not report flood depth, property-level hazard, overland flow or local drainage. Check ACTmapi Flood Map and obtain site-specific information.${floodIssues.length ? ` Layer issues: ${floodIssues.join("; ")}.` : ""}`
    );

    const bushfireHits = hitsFor(["bushfireOverview", "bushfireDetails"]);
    const bushfireIssues = issuesFor(["bushfireOverview", "bushfireDetails"]);
    const bushfireSummary = bushfireHits.length
      ? bushfireHits.map((result) => summarizeLayer(result, result.key === "bushfireDetails" ? ["Hazard_Category"] : [])).join("; ")
      : "No feature returned in the selected ACT Bushfire Prone Area layers";
    updateRow(
      "Bushfire Risk",
      bushfireIssues.length ? (bushfireHits.length ? "PARTIAL — MAPPED AREA" : "CHECK UNAVAILABLE — VERIFY") : (bushfireHits.length ? "FLAG — PRONE AREA MAPPED" : "NO MAPPED HIT — NOT CLEAR"),
      `${bushfireSummary}. Mapped prone-area status is screening evidence only, not a BAL rating or building-compliance assessment; confirm current requirements with ACT authorities.${bushfireIssues.length ? ` Layer issues: ${bushfireIssues.join("; ")}.` : ""}`
    );

    const heritageHits = hitsFor(["heritage"]);
    const heritageIssues = issuesFor(["heritage"]);
    const heritageSummary = heritageHits.length
      ? heritageHits.map((result) => summarizeLayer(result, ["HRcategory", "HRstatus"])).join("; ")
      : "No ACT Heritage Register feature intersected";
    const restrictedHeritage = heritageHits.some((result) =>
      result.features.some((feature) => /^(?:YES|Y|TRUE|1)$/i.test(String(firstActAttribute(feature.attributes, ["DataRestrictions"]))))
    );
    updateRow(
      "Heritage / Character",
      heritageIssues.length ? (heritageHits.length ? "PARTIAL — REGISTER HIT" : "CHECK UNAVAILABLE — VERIFY") : (heritageHits.length ? "FLAG — REGISTER FEATURE" : "NO MAPPED HIT — VERIFY"),
      `${heritageSummary}${restrictedHeritage ? "; restricted heritage details are withheld" : ""}. Confirm the exact place, registration status and local heritage controls with the ACT Heritage Register; no mapped hit is not a heritage clearance.${heritageIssues.length ? ` Layer issues: ${heritageIssues.join("; ")}.` : ""}`
    );

    const environmentalKeys = ["grasslands", "rarePlants", "threatenedFauna", "wetlands", "woodland"];
    const environmentalHits = hitsFor(environmentalKeys);
    const environmentalIssues = issuesFor(environmentalKeys);
    const environmentalSummary = environmentalHits.length
      ? environmentalHits.map((result) => summarizeLayer(result)).join("; ")
      : "No feature returned in the selected ACT natural-value layers";
    updateRow(
      "Environmental / Natural Values",
      environmentalIssues.length ? (environmentalHits.length ? "PARTIAL — MAPPED VALUE" : "CHECK UNAVAILABLE — VERIFY") : (environmentalHits.length ? "FLAG — MAPPED VALUE" : "NO MAPPED HIT — VERIFY"),
      `${environmentalSummary}. Grassland, species-habitat, wetland and woodland mapping is indicative; absence from these selected layers is not an ecological clearance and further survey may be required.${environmentalIssues.length ? ` Layer issues: ${environmentalIssues.join("; ")}.` : ""}`
    );

    const easementHits = hitsFor(["easements"]);
    const easementIssues = issuesFor(["easements"]);
    const airportKeys = [
      "airportBoundary", "airportFlightLine",
      ...airportNoiseDefinitions.map((definition) => definition.key)
    ];
    const airportHits = hitsFor(airportKeys);
    const airportIssues = issuesFor(airportKeys);
    const airportSummary = airportHits.map((result) =>
      summarizeLayer(result, ["NOISE_ZONE", "NOISE_DAY", "NOISE_NIGHT", "DESCRIPTION", "LIFECYCLE_STAGE"])
    );
    updateRow(
      "Airport / Flight Path",
      airportIssues.length ? (airportHits.length ? "PARTIAL — ACT AIRPORT/NOISE MAPPING" : "CHECK UNAVAILABLE — VERIFY")
        : airportHits.length ? "ACT AIRPORT/NOISE MAPPING — VERIFY" : "NO ACT AIRPORT/NOISE HIT — NOT CLEAR",
      `${airportSummary.length ? airportSummary.join("; ") : "No ACT airport boundary, safeguarding line or selected ACT Noise Zone feature intersected the matched geometry"}. These ACT-specific layers do not establish all aircraft routes or low-altitude flights; verify WebTrak and the airport operator's current advice.${airportIssues.length ? ` Layer issues: ${airportIssues.join("; ")}.` : ""}`
    );
    const electricitySummary = electricityHits.map((result) =>
      `${result.label}: ${result.features.length} mapped feature${result.features.length === 1 ? "" : "s"}`
    );
    const utilityIssues = [
      ...easementIssues,
      ...electricityIssues.map((result) => `${result.label}: ${result.error || "the service truncated the result"}`)
    ];
    updateRow(
      "Utilities / Easements",
      utilityIssues.length ? (easementHits.length || electricityHits.length ? "PARTIAL — MAPPED EASEMENT/ASSET" : "CHECK UNAVAILABLE — TITLE REQUIRED")
        : easementHits.length || electricityHits.length ? "MAPPED EASEMENT/ASSET — VERIFY TITLE" : "NO MAPPED HIT — TITLE REQUIRED",
      `${[
        easementHits.length ? easementHits.map((result) => summarizeLayer(result, ["PURPOSE", "PURPOSE_LIFECYCLE_STAGE"])).join("; ") : "No ACT easement feature intersected the matched geometry",
        ...electricitySummary
      ].join("; ")}. ACT easements are captured from deposited or survey plans and may or may not be registered on the lease. National electricity mapping does not cover every local service or registered right. Obtain a current title and plan search and confirm utilities separately.${utilityIssues.length ? ` Layer issues: ${utilityIssues.join("; ")}.` : ""}`
    );

    const developmentDetails = [
      propertyReference || "ACTmapi block matched",
      zoneSummary,
      overlaySummary,
      "Confirm permitted use, lease purpose, development controls, subdivision/unit-plan conditions and approvals with ACT Planning and Land Authority and the current Territory Plan."
    ];
    const developmentIssues = issuesFor(planningKeys);
    updateRow(
      "Zoning Development Potential",
      developmentIssues.length ? "PARTIAL ZONE/OVERLAY SCREEN — VERIFY FEASIBILITY" : "ZONE/OVERLAY SCREENED — VERIFY FEASIBILITY",
      `${developmentDetails.join(". ")}${developmentIssues.length ? `. Layer issues: ${developmentIssues.join("; ")}` : ""}.`
    );

    const schoolCard = Array.from(suburbGrid.children).find((card) =>
      card.querySelector("strong")?.textContent === "School Catchments"
    );
    if (schoolCard) {
      schoolCard.querySelector("p").textContent = "School priority-enrolment areas were not queried. Verify the current ACT Priority Enrolment Area and school availability directly with ACT Education; an area match does not guarantee enrolment.";
    }

    const layerIssues = layerResults
      .filter((result) => result.error || result.exceededTransferLimit)
      .map((result) => `${result.label}: ${result.error || "the service truncated the result"}`)
      .concat(electricityIssues.map((result) => `${result.label}: ${result.error || "the service truncated the result"}`));
    const liveCards = summaryGrid.querySelectorAll(".summary-card");
    if (liveCards[2]) {
      liveCards[2].querySelector(".summary-value").textContent = blockContextOnly
        ? "ACT block context only"
        : parsedAddress.unitNumber
          ? "ACT unit and block connected"
          : "ACT block connected";
      liveCards[2].querySelector(".summary-detail").textContent = [
        `${propertyReference}.`,
        blockContextOnly ? unitGeometryIssue : "",
        blockContextOnly ? "All mapped intersections refer to the parent block and are not unit-specific." : "",
        zoneHits.length ? "Territory Plan zone mapping intersects." : "A zone result still requires portal confirmation.",
        floodHits.length ? "The 1% AEP model extent intersects; this is coverage only." : "No flood-model extent hit; flood risk is not cleared.",
        bushfireHits.length ? "Bushfire-prone mapping intersects." : "No selected bushfire-prone layer hit; risk is not cleared.",
        environmentalHits.length ? "Selected natural-value mapping intersects." : "No selected natural-value hit; ecological clearance is not established.",
        `Heritage, title/easements, local drainage, school intake and formal planning confirmation require separate verification. ${airportSummary.length ? "ACT airport/noise mapping intersects." : "No ACT airport/noise feature hit returned."} ${electricitySummary.length ? electricitySummary.join("; ") : "No national electricity feature hit returned; local utilities and title easements remain to be verified."}`
      ].join(" ");
    }

    liveCheckTitle.textContent = [
      blockContextOnly
        ? "ACT UNIT ADDRESS MATCHED — BLOCK CONTEXT ONLY"
        : parsedAddress.unitNumber ? "ACT UNIT / BLOCK MATCHED" : "ACT BLOCK MATCHED",
      zoneHits.length ? "TERRITORY PLAN ZONE MAPPED" : "PLANNING: VERIFY",
      bushfireHits.length ? "BUSHFIRE-PRONE MAPPING" : "",
      environmentalHits.length ? "NATURAL VALUE MAPPED" : "",
      layerIssues.length ? "PARTIAL DATA" : ""
    ].filter(Boolean).join(" · ");
    liveCheckDetail.textContent = [
      `${matchedAddressText}. ${propertyReference}. Matched by exact street number, street, Division/locality${parsedAddress.unitNumber ? " and ACTmapi unit address record" : ""}; ACTmapi does not provide a postcode, so any entered postcode was not verified.`,
      blockContextOnly
        ? `${unitGeometryIssue} Overlays use the parent block geometry for context only; none of these results is attributed to Unit ${parsedAddress.unitNumber}. Verify the exact unit against ${unitPlan ? `Unit Plan ${unitPlan}` : "the registered unit plan"} and current title.`
        : parsedAddress.unitNumber
          ? "Unit overlays use the matched registered ACTGOV_UNIT geometry; the unit plan and current lease/title still define legal interests."
          : "Overlays use the matched ACTGOV block geometry; ACTmapi cautions that the legal block boundary is defined by the deposited plan.",
      blockStage && normalizeActText(blockStage) !== "REGISTERED"
        ? `Mapped block lifecycle is ${blockStage}; confirm registration against the deposited plan and current title.`
        : "",
      `Flood extent is not a flood-depth/risk result. Bushfire and natural-value layers are screening only; no mapped hit is not a clearance. ${airportSummary.length ? `Airport/noise: ${airportSummary.join("; ")}. ` : "No ACT airport/noise feature hit returned. "}${electricitySummary.length ? `Electricity: ${electricitySummary.join("; ")}.` : "No national electricity feature hit returned."}`,
      restrictedHeritage ? "Restricted heritage details were not returned in this report." : "",
      layerIssues.length ? `Unavailable or truncated layers: ${layerIssues.join("; ")}.` : "",
      "Confirm current zoning, flood/drainage, bushfire, heritage, environmental values, title/easements and approvals with the responsible ACT authorities."
    ].filter(Boolean).join(" ");
  } catch (error) {
    liveCheckTitle.textContent = "ACT live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the exact address, block/unit and current controls in ACTmapi and the relevant ACT authorities.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}


