const propertyAddress = document.querySelector("#property-address");
const propertySource = document.querySelector("#property-source");
const summaryGrid = document.querySelector("#summary-grid");
const riskMatrix = document.querySelector("#risk-matrix");
const pendingCount = document.querySelector("#pending-count");
const infrastructureGrid = document.querySelector("#infrastructure-grid");
const suburbGrid = document.querySelector("#suburb-grid");
const suburbHeading = document.querySelector("#suburb-heading");
const valuationGrid = document.querySelector("#valuation-grid");
const sourcesGrid = document.querySelector("#sources-grid");
const liveCheckTitle = document.querySelector("#live-check-title");
const liveCheckDetail = document.querySelector("#live-check-detail");
const liveCheckButton = document.querySelector("#live-check-button");

function cleanReportAddress(rawAddress) {
  if (!rawAddress) return "";
  return rawAddress
    .replace(/\s+/g, " ")
    .replace(/\bVic(toria)?\b/gi, (value) => value.toLowerCase().startsWith("victoria") ? "VIC" : "VIC")
    .replace(/St,\s*reet/gi, "Street")
    .replace(/Massey\s+Massey/gi, "Massey")
    .replace(/\s*[-–—]\s*(?:realestate\.com\.au|domain\.com\.au)\s*$/i, "")
    .replace(/,\s*(?:realestate\.com\.au|domain\.com\.au)\s*$/i, "")
    .replace(/\bStreetOran\b/gi, "Street, Oran")
    .replace(/,\s*,/g, ",")
    .trim();
}

const stateNames = {
  NSW: "New South Wales", VIC: "Victoria", QLD: "Queensland", WA: "Western Australia",
  SA: "South Australia", TAS: "Tasmania", ACT: "Australian Capital Territory", NT: "Northern Territory"
};

const qldCouncilDirectoryUrl = "https://www.dlgwv.qld.gov.au/local-government/for-the-community/local-government-directory/search-the-local-government-directory";
const qldPlanningSchemesUrl = "https://www.planning.qld.gov.au/planning-framework/plan-making/local-planning/local-planning-schemes";
const actMapServicesRoot = "https://services1.arcgis.com/E5n4f1VY84i0xSjy/arcgis/rest/services";

const stateRoutes = {
  NSW: {
    planning: ["NSW Planning Portal Spatial Viewer", "https://www.planningportal.nsw.gov.au/spatialviewer/", "Check zoning, HCA, FPA/PMF, acid sulfate soils, bush fire and heritage layers."],
    flood: ["NSW Planning Portal / local council flood study", "https://www.planningportal.nsw.gov.au/spatialviewer/", "Check FPA and PMF, overland flow and council flood study."],
    bushfire: ["NSW RFS Bush Fire Prone Land", "https://www.planningportal.nsw.gov.au/spatialviewer/", "Check Bush Fire Prone Land and council vegetation mapping."],
    heritage: ["NSW Heritage", "https://www.environment.nsw.gov.au/topics/heritage/search-heritage-registers", "Check State Heritage Register and local HCA/heritage overlay."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF and low-altitude flight paths."],
    school: ["NSW School Finder", "https://schoolfinder.education.nsw.gov.au/", "Verify primary and secondary catchments."],
    crime: ["BOCSAR Crime Mapping", "https://crimetool.bocsar.nsw.gov.au/", "Compare suburb trends with NSW state benchmarks."],
    infrastructure: ["NSW Infrastructure and Transport projects", "https://www.transport.nsw.gov.au/projects", "Check NSW Infrastructure Pipeline and acquisition/rail corridor risks."]
  },
  VIC: {
    planning: ["VicPlan", "https://mapshare.vic.gov.au/vicplan/", "The live screen reports mapped zones and overlays for a uniquely matched cadastral parcel; verify schedules, permits and local controls."],
    flood: ["VicPlan / Melbourne Water", "https://mapshare.vic.gov.au/vicplan/", "The live screen checks planning overlays such as LSIO, FO and SBO; this is not a flood study. Use Melbourne Water and council flood information."],
    bushfire: ["VicPlan — BMO/BPA", "https://mapshare.vic.gov.au/vicplan/", "The live screen checks mapped BMO/BPA intersections; obtain BAL advice and confirm current requirements."],
    heritage: ["VicPlan / Heritage Victoria", "https://mapshare.vic.gov.au/vicplan/", "The live screen checks planning-scheme heritage overlays and the Victorian Heritage Register; confirm local controls with council."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check MAEO1/MAEO2/AEO, ANEF and low-altitude flight paths."],
    school: ["Find My School", "https://www.findmyschool.vic.gov.au/", "Verify designated primary and secondary zones."],
    crime: ["Crime Statistics Victoria", "https://www.crimestatistics.vic.gov.au/", "Compare LGA/suburb trends with Victoria benchmarks."],
    infrastructure: ["Victoria's Big Build", "https://bigbuild.vic.gov.au/", "Check SRL, rail/road projects and VPA precinct structure plans."]
  },
  QLD: {
    planning: ["Queensland local planning schemes", qldPlanningSchemesUrl, "Each local government has its own planning scheme. Use the DCDB-matched council below to verify local zoning and controls; statewide layers are not a council scheme."],
    flood: ["FloodCheck Queensland", "https://floodcheck.information.qld.gov.au/", "Check study coverage, then obtain property-specific flood and overland-flow information from the local government matched to the parcel."],
    bushfire: ["Queensland Globe", "https://qldglobe.information.qld.gov.au/", "Check current bushfire-prone area mapping and the matched local government's planning scheme; obtain BAL advice where relevant."],
    heritage: ["Queensland Heritage Register", "https://apps.des.qld.gov.au/heritage-register/", "Check the State Register and the matched local government's heritage and character controls."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and under-flight zones."],
    school: ["EdMap", "https://qgso.qld.gov.au/maps/edmap/", "Verify public school catchments and entry areas."],
    crime: ["Queensland Police crime map", "https://mypolice.qld.gov.au/", "Check suburb incident patterns and trend context."],
    infrastructure: ["Queensland infrastructure projects", "https://infrastructure.qld.gov.au/projects/", "Check Cross River Rail, 2032 venues and local government pipelines."]
  },
  WA: {
    planning: ["WA Property and Planning — Region Schemes", "https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Property_and_Planning/MapServer", "Check MRS/region-scheme zoning, reserves and structure-plan context; confirm local R-Codes in the LGA scheme."],
    flood: ["WA flood information", "https://www.wa.gov.au/organisation/department-of-water-and-environmental-regulation/western-australian-floodplain-management-policy", "Check plan mapping, drainage and council/Department flood studies."],
    bushfire: ["WA DFES — Map of Bush Fire Prone Areas", "https://maps.slip.wa.gov.au/landgate/bushfireprone/", "Check designated bushfire prone land, then obtain BAL advice."],
    heritage: ["inHerit — WA State and local heritage", "https://inherit.dplh.wa.gov.au/Public/", "Search the State Register and local government heritage lists; confirm the exact address and place record."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and low-altitude flight paths."],
    school: ["WA Schools Online", "https://www.det.wa.edu.au/schoolsonline/home.do", "Verify local public school catchments and enrolment policies."],
    crime: ["WA Police crime statistics", "https://www.police.wa.gov.au/Crime/Crime-Statistics", "Compare suburb crime trends with WA benchmarks."],
    infrastructure: ["METRONET", "https://metronet.wa.gov.au/", "Check stations, corridors and Local Planning Strategy/precinct impacts."]
  },
  SA: {
    planning: ["SAPPA — Planning and Design Code", "https://sappa.plan.sa.gov.au/", "Review the zone, subzone, overlays and variations returned for the SAPPA planning PID; verify that PID against the exact parcel boundary, then confirm policies and development controls with PlanSA and council."],
    flood: ["SAPPA — Planning Code flood overlays", "https://sappa.plan.sa.gov.au/", "Check flooding and coastal-flooding overlays; these are planning screens, not a flood study or property-level flood determination. Obtain council and site-specific information."],
    bushfire: ["SAPPA — Bushfire overlays", "https://sappa.plan.sa.gov.au/", "Check mapped bushfire hazard overlays and current bushfire-prone area requirements; obtain site-specific BAL advice where relevant."],
    heritage: ["SA Heritage Places", "https://apps.planning.sa.gov.au/HeritageSearch/HeritageSearch.aspx", "Review SAPPA heritage overlays and the State Heritage Register; confirm local heritage status with council."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and low-altitude flight paths."],
    school: ["SA Find a School", "https://www.education.sa.gov.au/schools-and-education/find-school", "Verify designated enrolment zones."],
    crime: ["SA Police crime statistics", "https://www.police.sa.gov.au/sa-police-news-assets/documents/crime-statistics", "Compare suburb trends with SA benchmarks."],
    infrastructure: ["SA Department for Infrastructure", "https://www.dit.sa.gov.au/infrastructure", "Check transport, road and rail projects."]
  },
  TAS: {
    planning: ["Tasmanian Planning Commission", "https://www.planning.tas.gov.au/other-resources/tasmanian-planning-scheme", "Check the current Tasmanian Planning Scheme zone, codes, overlays and Local Provisions Schedule with the relevant council."],
    flood: ["theLIST / council flood information", "https://www.thelist.tas.gov.au/app/content/home", "Review mapped 1% AEP riverine/overland values, then obtain current council and site-specific flood information; NoData is not a clearance."],
    bushfire: ["Tasmania Fire Service", "https://www.fire.tas.gov.au/", "Check bushfire-prone area mapping and planning/building controls; obtain site-specific advice where indicated."],
    heritage: ["Tasmanian Heritage Register", "https://heritage.tas.gov.au/heritage-listed-places/search-the-register", "Check the state register and local planning-scheme heritage controls; request formal confirmation where required."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and flight paths."],
    school: ["DECYP school intake areas", "https://www.decyp.tas.gov.au/learning/find-your-local-school/", "Verify current intake areas and enrolment directly with DECYP; the 2024 LIST layer is marked for DoE use only."],
    crime: ["Tasmania Police", "https://www.police.tas.gov.au/", "Use current public crime releases for area-level context; this report does not produce an address-level crime result."],
    infrastructure: ["Transport Tasmania projects and roadworks", "https://www.transport.tas.gov.au/", "Check current state transport projects, roadworks, corridors and acquisition information."]
  },
  ACT: {
    planning: ["ACTmapi Territory Plan", "https://apps.vertigisstudio.com/web/?app=fda1fb052a9a4c92bdd6d983755a2dd3", "Check the matched block or unit against Territory Plan zones and gazetted/proposed overlays."],
    flood: ["ACTmapi Flood Map", "https://apps.vertigisstudio.com/web/?app=7affc53cc1ca47a7b84e71bae3304932", "The live 1% AEP layer reports model extent only; confirm flood depth, drainage and site-specific risk."],
    bushfire: ["ACTmapi Bushfire Map", "https://apps.vertigisstudio.com/web/?app=27c9d1abb14f4dc0805dd3b36585096f", "Check the current Bushfire Prone Area map; a mapped result is not a BAL or building-compliance assessment."],
    heritage: ["ACTmapi Heritage Map", "https://apps.vertigisstudio.com/web/?app=78c7cf2e72fa43599e2667b0e1dc8468", "Check the ACT Heritage Register and any local heritage controls for the exact block or unit."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and low-altitude flight paths."],
    school: ["ACT Priority Enrolment Areas", "https://www.education.act.gov.au/public-school-life/enrolling-in-an-act-public-school", "Verify designated public school areas."],
    crime: ["ACT Policing crime statistics", "https://police.act.gov.au/crime-data", "Compare suburb trends with ACT benchmarks."],
    infrastructure: ["Built for Canberra", "https://www.builtforcanberra.com.au/", "Check transport, light rail and urban renewal projects."]
  },
  NT: {
    planning: ["NR Maps", "https://nrmaps.nt.gov.au/nrmaps.html", "Check the NR Maps cadastral planning-zone code and NT Planning Scheme overlays; confirm current controls with DIPL and the relevant local authority."],
    flood: ["NR Maps / local flood studies", "https://nrmaps.nt.gov.au/nrmaps.html", "Check riverine flood, storm surge, drainage and planning-scheme overlays; the live check queries selected 2100 storm-surge polygons only."],
    bushfire: ["Bushfire NT / NR Maps", "https://www.pfes.nt.gov.au/incidentmap", "Check current property-level bushfire mapping and local controls; NR Maps fire management/protection zones are not a bushfire-risk determination."],
    heritage: ["NT Heritage Register", "https://nt.gov.au/property/building-and-development/heritage-listings", "Check NT and local heritage controls."],
    airport: ["Airservices WebTrak", "https://aircraftnoise.com.au/", "Check ANEF contours and low-altitude flight paths."],
    school: ["NT School Search", "https://nt.gov.au/learning/primary-and-secondary-students/enrolling-in-school", "Verify school intake arrangements."],
    crime: ["NT Police crime statistics", "https://police.nt.gov.au/", "Compare suburb trends with NT benchmarks."],
    infrastructure: ["DIPL projects", "https://dipl.nt.gov.au/projects", "Check roads, utilities and government infrastructure pipeline."]
  }
};

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function setMatrixStatus(statusElement, status) {
  const normalizedStatus = String(status || "").toUpperCase();
  const hasNoFinding = /\bNO\b.*\b(?:HIT|FEATURE|INTERSECTION|MAPPED|RETURNED|EXTENT)\b/.test(normalizedStatus);
  const hasDataGap = /\b(?:PARTIAL|UNAVAILABLE|NOT QUERIED)\b/.test(normalizedStatus)
    || /\bNO\b.*\b(?:LAYER|SERVICE)\b/.test(normalizedStatus);
  const hasFinding = !hasNoFinding
    && /\b(?:FLAG|MAPPED|MAPPING|HIT|INTERSECTION|INTERSECTS|PROVISIONAL|CONFIRMED|FEATURE|EXTENT|COVERAGE|ZONE CODE)\b/.test(normalizedStatus);
  statusElement.textContent = status;
  statusElement.dataset.tone = hasDataGap ? "partial" : hasFinding ? "detected" : "pending";
}

function parseAddress(address) {
  address = cleanReportAddress(address);
  const postcodeMatch = address.match(/\b(\d{4})\b/);
  const commaParts = address.split(",").map((part) => part.trim()).filter(Boolean);
  const suburbMatch = commaParts.find((part) =>
    !/^\d+\s/.test(part)
    && !/\b(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/i.test(part)
  );
  return {
    postcode: postcodeMatch?.[1] || "Not identified",
    suburb: suburbMatch || "Suburb not identified"
  };
}

function parseJurisdictionAddress(state, address) {
  const stateCode = String(state || "").toUpperCase();
  const parser = {
    NSW: parseNswAddress,
    VIC: parseVicAddress,
    QLD: parseQldAddress,
    WA: parseWaAddress,
    SA: parseSaAddress,
    TAS: parseTasAddress,
    ACT: parseActAddress,
    NT: parseNtAddress
  }[stateCode];
  if (!parser) return null;

  const stateMatch = String(address || "").match(/(?:,\s*|\s+)(NSW|NEW SOUTH WALES|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)(?:\s+\d{4})?\s*$/i);
  if (stateMatch) {
    const aliasToCode = {
      NSW: "NSW", "NEW SOUTH WALES": "NSW",
      VIC: "VIC", VICTORIA: "VIC",
      QLD: "QLD", QUEENSLAND: "QLD",
      WA: "WA", "WESTERN AUSTRALIA": "WA",
      SA: "SA", "SOUTH AUSTRALIA": "SA",
      TAS: "TAS", TASMANIA: "TAS",
      ACT: "ACT", "AUSTRALIAN CAPITAL TERRITORY": "ACT",
      NT: "NT", "NORTHERN TERRITORY": "NT"
    };
    if (aliasToCode[stateMatch[1].toUpperCase()] !== stateCode) return null;
  }
  return parser(address);
}

function addDetailCard(container, title, text) {
  const card = makeElement("article", "detail-card");
  card.append(makeElement("strong", "", title), makeElement("p", "", text));
  container.append(card);
}

function renderSummary(report) {
  const entries = [
    ["Jurisdiction", report.state ? stateNames[report.state] : "Not identified", report.state ? `State code: ${report.state}` : "Choose the state before using state portals."],
    ["Source listing", report.sourceHost || "Manually entered", report.sourceHost ? "Imported by your click from the active page." : "No listing page was attached."],
    ["Live data", "Not connected", "No geocoding, market, crime, school or overlay API was queried."]
  ];
  entries.forEach(([label, value, detail]) => {
    const card = makeElement("article", "summary-card");
    card.append(makeElement("div", "summary-label", label), makeElement("div", "summary-value", value), makeElement("div", "summary-detail", detail));
    summaryGrid.append(card);
  });
}

function renderMatrix(report) {
  const route = stateRoutes[report.state];
  const checkCount = ["QLD", "SA", "TAS", "ACT", "NT"].includes(report.state) ? 8 : 7;
  if (!route) {
    pendingCount.textContent = `${checkCount} checks · jurisdiction not identified`;
  } else {
    pendingCount.textContent = `${checkCount} checks · all require live verification`;
  }
  const rows = [
    ["Planning Zone", "VERIFY ON PORTAL", `${route?.planning[2] || "Check the applicable planning scheme"} via ${route?.planning[0] || "the state planning portal"}`],
    ["Flood / Overland Flow", "VERIFY ON PORTAL", `${route?.flood[2] || "Check flood and overland flow mapping"}; 1% AEP and stormwater layers where available`],
    ["Bushfire Risk", "VERIFY ON PORTAL", `${route?.bushfire[2] || "Check the designated bushfire layer"}; record any BAL requirement`],
    ["Heritage / Character", "VERIFY ON PORTAL", `${route?.heritage[2] || "Check state and local heritage registers"}`],
    ...(report.state === "QLD"
      ? [["Environmental / Wetlands", "VERIFY ON PORTAL", "Check Queensland MSES and wetland protection mapping; state mapping is a screening result, not an approval determination."]]
      : []),
    ...(report.state === "TAS"
      ? [["Environmental / Natural Values", "VERIFY ON PORTAL", "Check threatened native vegetation mapping and site-specific natural values; a mapped-layer search is screening only."]]
      : report.state === "SA"
        ? [["Environmental / Natural Values", "VERIFY ON PORTAL", "Review any SAPPA Planning and Design Code tree or environmental overlays, then separately check Native Vegetation, River Murray floodplain, Character Preservation District and Environment and Food Production Area mapping; no hit is not an environmental clearance."]]
      : report.state === "ACT"
        ? [["Environmental / Natural Values", "VERIFY ON PORTAL", "Screen ACT grassland, rare-plant habitat, threatened-fauna habitat, wetlands and threatened woodland layers; mapped habitat is indicative and no hit is not an ecological clearance."]]
      : []),
    ...(report.state === "NT"
      ? [["Environmental / Natural Values", "VERIFY ON PORTAL", "Check mapped parks/reserves, important wetlands and conservation-significance sites; selected layers are screening only and no hit is not an environmental clearance."]]
      : []),
    ["Airport / Flight Path", route ? "RUN LIVE CHECK" : "VERIFY ON PORTAL", route
      ? "Run the state check for available airport/noise layers; missing map coverage, low-altitude flight paths and WebTrak still require separate review."
      : "Check ANEF and flight-path maps; WebTrak and <3,000 ft paths"],
    ["Utilities / Easements", route ? "RUN LIVE CHECK" : "VERIFY ON PORTAL", route
      ? "Run the state check for available mapped assets/easements; title easements and assets absent from public datasets still require verification."
      : "Check Digital Atlas of Australia, RFNSA towers, HV transmission easements, title easements and council infrastructure maps"],
    ["Zoning Development Potential", route ? "RUN LIVE CHECK" : "VERIFY ON PORTAL", route
      ? "Run the state check for available zoning, lot-size/height controls and development overlays; verify actual feasibility with council and title records."
      : "Confirm minimum lot size, density caps, subdivision/granny flat/duplex feasibility and lot registration"]
  ];
  rows.forEach(([category, status, action]) => {
    const tr = document.createElement("tr");
    tr.dataset.category = category;
    const categoryCell = makeElement("td", "", category);
    const statusCell = document.createElement("td");
    const statusLabel = makeElement("span", "matrix-status");
    setMatrixStatus(statusLabel, status);
    statusCell.append(statusLabel);
    tr.append(categoryCell, statusCell, makeElement("td", "", action));
    riskMatrix.append(tr);
  });
}

async function queryNationalElectricityAssets(geometry, inputSpatialReference, distanceMeters = 0) {
  if (!geometry || !inputSpatialReference) {
    throw new Error("A mapped property geometry and spatial reference are required for the national electricity screen.");
  }
  const queryGeometry = geometry.spatialReference
    ? geometry
    : { ...geometry, spatialReference: { wkid: inputSpatialReference } };
  return Promise.all([
    { key: "substations", layerId: 0, label: "Geoscience Australia substations" },
    { key: "powerLines", layerId: 2, label: "Geoscience Australia power lines" }
  ].map(async (layer) => {
    const parameters = new URLSearchParams({
      f: "json",
      where: "1=1",
      geometry: JSON.stringify(queryGeometry),
      geometryType: queryGeometry.rings ? "esriGeometryPolygon" : "esriGeometryPoint",
      inSR: String(inputSpatialReference),
      spatialRel: "esriSpatialRelIntersects",
      outFields: "*",
      returnGeometry: "false",
      resultRecordCount: "100"
    });
    if (distanceMeters > 0) {
      parameters.set("distance", String(distanceMeters));
      parameters.set("units", "esriSRUnit_Meter");
    }
    const url = `https://services.ga.gov.au/gis/rest/services/Electricity_Infrastructure/MapServer/${layer.layerId}/query`;
    const usePost = parameters.toString().length > 1800;
    const requestUrl = usePost ? url : `${url}?${parameters.toString()}`;
    const requestOptions = usePost
      ? {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: parameters.toString()
        }
      : {};
    try {
      const response = await fetch(requestUrl, requestOptions);
      if (!response.ok) throw new Error(`${layer.label} query returned HTTP ${response.status}`);
      const data = await response.json();
      if (data.error) {
        throw new Error(`${layer.label} query failed${data.error.code ? ` (${data.error.code})` : ""}: ${data.error.message || "unknown service error"}`);
      }
      if (!Array.isArray(data.features)) throw new Error(`${layer.label} query returned no feature list`);
      return {
        ...layer,
        features: data.features,
        exceededTransferLimit: Boolean(data.exceededTransferLimit)
      };
    } catch (error) {
      return { ...layer, error: error.message || String(error), features: [] };
    }
  }));
}

function renderInfrastructure(report) {
  const route = stateRoutes[report.state];
  addDetailCard(infrastructureGrid, "Positive Catalysts", route
    ? `VERIFY ON PORTAL: search ${route.infrastructure[0]} for funded projects, stations, town centres and employment hubs within 800m–1.5km.`
    : "VERIFY ON PORTAL: identify planned stations, town centres and major employment hubs.");
  addDetailCard(infrastructureGrid, "Potential Blight / Acquisition", route
    ? `Check ${route.infrastructure[0]}, rail/road widening plans, compulsory acquisition areas and adjacent industrial buffers.`
    : "Check state infrastructure, rail, road widening and acquisition maps.");
}

function renderSuburb(report) {
  const address = parseAddress(report.address);
  suburbHeading.textContent = `3. Suburb & Liveability Snapshot (${address.suburb}, ${address.postcode})`;
  const route = stateRoutes[report.state];
  addDetailCard(suburbGrid, "Supply & Demand", "Vacancy Rate: Not verified | Owner-Occupier Ratio: Not verified | Market Balance: Not verified. Live SQM Research and OnTheHouse data are required.");
  addDetailCard(suburbGrid, "School Catchments", route
    ? `Primary: VERIFY ON PORTAL | Secondary: VERIFY ON PORTAL via ${route.school[0]}; check ICSEA on My School.`
    : "School catchments: VERIFY ON PORTAL via the applicable state school finder.");
  addDetailCard(suburbGrid, "Safety / Crime Trend", route
    ? `VERIFY ON PORTAL via ${route.crime[0]}. Compare improving/stable/elevated trends with the state benchmark.`
    : "VERIFY ON PORTAL with the applicable state crime statistics service.");
  addDetailCard(suburbGrid, "Demographics", "Median household income and household structure were not queried. Verify with ABS Census and .id Social Atlas.");
}

function renderValuation(report) {
  const address = parseAddress(report.address);
  const price = report.priceGuide || "No Guide Provided";
  const land = report.landSize ? `${report.landSize} sqm` : "Land size not provided";
  const landText = report.landSize && /[$]/.test(price)
    ? `Use the price guide and reported land size only after normalising finance-ready comparable evidence.`
    : "No live sold-comparable evidence was queried.";
  addDetailCard(valuationGrid, "Price Guide Assessment", `${price} — ${report.priceGuide ? "Provisionally assess against recent sales; valuation status is not determined." : "No Guide Provided"}`);
  addDetailCard(valuationGrid, "Comparable Sales Filter", `Search ${address.suburb} sold over the last 6 months; ${land}; ${report.bedrooms ? `${report.bedrooms} bedrooms` : "bedrooms not provided"}; match property type and condition.`);
  addDetailCard(valuationGrid, "Property Profile", `${report.propertyType || "Property type not provided"} | ${land} | ${report.bedrooms ? `${report.bedrooms} bedrooms` : "Bedrooms not provided"}.`);
  addDetailCard(valuationGrid, "Buyer's Agent Action Item", `Before offer: verify exact lot/plan, zoning certificates and overlays, flood/bushfire/heritage/airport evidence, easements, title restrictions, approved plans, building/pest defects, recent comparable sales, and contract disclosures. ${landText}`);
}

function renderSources(report) {
  const route = stateRoutes[report.state];
  if (!route) return;
  const sourceMap = [
    route.planning, route.flood, route.bushfire, route.heritage,
    route.airport, route.school, route.crime, route.infrastructure
  ];
  sourceMap.forEach(([name, url, detail]) => {
    const card = makeElement("article", "source-card");
    card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
    const link = makeElement("a", "source-link", "Open official source ↗");
    if (report.state === "WA" && /inHerit/i.test(name)) {
      const parsed = parseWaAddress(report.address);
      link.href = parsed
        ? `https://inherit.dplh.wa.gov.au/Public/Search/Results?newSearch=True&streetNameContains=${encodeURIComponent(parsed.roadName)}&suburbOrTownContains=${encodeURIComponent(parsed.locality)}`
        : "https://inherit.dplh.wa.gov.au/Public/";
    } else {
      link.href = url;
    }
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.append(link);
    sourcesGrid.append(card);
  });
  if (report.state === "VIC") {
    const card = makeElement("article", "source-card");
    card.append(
      makeElement("h3", "source-name", "VicPlan public map services"),
      makeElement("p", "source-detail", "The live check matches a normalized address and postcode to one VicPlan property record, follows its property identifier to one linked parcel geometry, then queries selected zone, overlay, BMO/BPA, Heritage Register, airport-environs/ANEF and national electricity layers. It does not independently confirm active address status or exact address-point containment; title easements, low-altitude flight paths, local flood studies, permits and council controls still require confirmation.")
    );
    const link = makeElement("a", "source-link", "Open VicPlan map services ↗");
    link.href = "https://plan-gis.mapshare.vic.gov.au/arcgis/rest/services/Planning/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.append(link);
    sourcesGrid.append(card);
  }
  if (["NSW", "VIC"].includes(report.state)) {
    const card = document.createElement("article");
    card.className = "source-card";
    card.append(
      makeElement("h3", "source-name", "Geoscience Australia — Electricity Infrastructure"),
      makeElement("p", "source-detail", "The live check screens the matched parcel against mapped national power lines and substations. Dataset coverage is not a title or easement search and does not include every local distribution, telecommunications, water or gas asset.")
    );
    const link = makeElement("a", "source-link", "Open electricity infrastructure service ↗");
    link.href = "https://services.ga.gov.au/gis/rest/services/Electricity_Infrastructure/MapServer";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.append(link);
    sourcesGrid.append(card);
  }
  if (report.state === "WA") {
    const utilitySources = [
      ["Digital Atlas of Australia", "https://digital.atlas.gov.au/", "Check national transmission, road, rail and environmental datasets; confirm exact parcel intersections."],
      ["RFNSA — mobile base stations", "https://www.rfnsa.com.au/", "Search nearby Australian mobile network base stations and open EME reports."],
      ["Landgate — title and easements", "https://www.landgate.wa.gov.au/", "Obtain current title/search records and confirm registered easements with a qualified conveyancer."]
    ];
    utilitySources.forEach(([name, url, detail]) => {
      const card = makeElement("article", "source-card");
      card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
      const link = makeElement("a", "source-link", "Open official source ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
      sourcesGrid.append(card);
    });
  }
  if (report.state === "QLD") {
    const qldSources = [
      ["Queensland Globe", "https://qldglobe.information.qld.gov.au/", "Review state planning, environmental, bushfire and other available map layers for the exact parcel."],
      ["Queensland DCDB and address service", "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer", "The live check uses the Queensland address locator and cadastral parcel layer. Confirm the legal parcel and easements against the current title."]
    ];
    qldSources.forEach(([name, url, detail]) => {
      const card = makeElement("article", "source-card");
      card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
      const link = makeElement("a", "source-link", "Open official source ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
      sourcesGrid.append(card);
    });
    const councilCard = makeElement("article", "source-card");
    councilCard.dataset.qldCouncilSource = "true";
    councilCard.append(
      makeElement("h3", "source-name", "Local council planning and flood portals"),
      makeElement("p", "source-detail", "Run the QLD parcel check to identify the local government from the matched DCDB parcel. Use the official directory to open that council's planning scheme and local flood information; these council portals are not queried automatically."),
    );
    const councilLink = makeElement("a", "source-link", "Open official Queensland council directory ↗");
    councilLink.href = qldCouncilDirectoryUrl;
    councilLink.target = "_blank";
    councilLink.rel = "noopener noreferrer";
    councilCard.append(councilLink);
    sourcesGrid.append(councilCard);
  }
  if (report.state === "TAS") {
    const tasSources = [
      ["Land Tasmania — theLIST", "https://www.thelist.tas.gov.au/app/content/home", "Review official cadastral, planning and flood mapping. The live check uses public LIST ArcGIS services; map layers are screening evidence only."],
      ["Land Tasmania — Land Titles Office", "https://nre.tas.gov.au/land-tasmania/land-titles-office", "Obtain a current title and confirm registered easements, restrictions and title particulars; cadastral PID/volume/folio data is not a title search."],
      ["LIST ArcGIS services", "https://services.thelist.tas.gov.au/arcgis/rest/services", "The live check queries address, parcel, planning, flood, heritage, natural-values and selected infrastructure layers. Data is © State of Tasmania."],
      ["LIST Web Services Terms and Conditions", "https://listdata.thelist.tas.gov.au/public/LISTWebServicesTermsConditions.pdf", "Review the service terms before relying on or redistributing returned data."]
    ];
    tasSources.forEach(([name, url, detail]) => {
      const card = makeElement("article", "source-card");
      card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
      const link = makeElement("a", "source-link", "Open official source ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
      sourcesGrid.append(card);
    });
  }
  if (report.state === "SA") {
    const saSources = [
      ["SAPPA — South Australian Property and Planning Atlas", "https://sappa.plan.sa.gov.au/", "The live check sends an exact address to the official locator, then uses its valuation reference to retrieve a planning PID and Planning and Design Code zone, subzone, overlays and variations. It does not confirm parcel geometry, title interests or utility assets."],
      ["PlanSA — SAPPA guidance and P&D Code datasets", "https://plan.sa.gov.au/our_planning_system/plan_sa/south_australian_property_and_planning_atlas", "Review current map coverage, underlying planning-policy details and official dataset downloads."],
      ["SAILIS — Land Services SA", "https://sailis.lssa.com.au/home/auth/login", "Obtain a current title and plan search; valuation/cadastral map references do not establish ownership or registered easements."]
    ];
    saSources.forEach(([name, url, detail]) => {
      const card = makeElement("article", "source-card");
      card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
      const link = makeElement("a", "source-link", "Open official source ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
      sourcesGrid.append(card);
    });
  }
  if (report.state === "ACT") {
    const actSources = [
      ["ACTmapi Environment Map", "https://apps.vertigisstudio.com/web/?app=71d40a83bb1341c88b7207517f0ce213", "Review broader ACT environmental mapping. Live natural-value intersections are screening only and may require on-site survey."],
      ["ACTmapi public feature services", actMapServicesRoot, "The live check queries ACT address, block/unit, Territory Plan, flood-extent, bushfire, heritage, easement and selected environmental datasets. Mapped boundaries do not replace the deposited plan."],
      ["Access Canberra", "https://www.accesscanberra.act.gov.au/", "Obtain current lease, title and deposited-plan records; public map data does not establish ownership or registered interests."]
    ];
    actSources.forEach(([name, url, detail]) => {
      const card = makeElement("article", "source-card");
      card.append(makeElement("h3", "source-name", name), makeElement("p", "source-detail", detail));
      const link = makeElement("a", "source-link", "Open official source ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
      sourcesGrid.append(card);
    });
  }
}

function updateQldCouncilSourceCard(localAuthority) {
  const card = sourcesGrid.querySelector("[data-qld-council-source]");
  if (!card) return;
  const detail = card.querySelector(".source-detail");
  const link = card.querySelector(".source-link");
  const council = String(localAuthority || "").trim();
  if (!detail || !link) return;

  if (council) {
    if (["GOLDCOAST", "GOLDCOASTCITY"].includes(normalizeQldText(council))) {
      detail.textContent = `The matched DCDB parcel is within ${council}. Open the Gold Coast City Plan for local zoning and controls; use the council website for property-specific flood, overland-flow and heritage checks. These council portals are not queried automatically.`;
      link.href = "https://cityplan.goldcoast.qld.gov.au/";
      link.textContent = "Open Gold Coast City Plan ↗";
    } else {
      detail.textContent = `The matched DCDB parcel is within ${council}. Use the official directory to open its council website and find the current planning scheme, flood/overland-flow and local heritage tools. These council portals are not queried automatically.`;
      link.href = qldCouncilDirectoryUrl;
      link.textContent = `Find ${council} in the official council directory ↗`;
    }
  } else {
    detail.textContent = "The parcel response did not include a local-government name. Use the parcel location in the official directory; Queensland postcodes can cross council boundaries. Local council planning and flood portals are not queried automatically.";
    link.href = qldCouncilDirectoryUrl;
    link.textContent = "Open official Queensland council directory ↗";
  }
}


async function loadReport() {
  if (!globalThis.chrome?.storage?.local) {
    propertyAddress.textContent = "Extension context required";
    propertySource.textContent = "Load this folder as an unpacked Chrome extension, then create the report from its popup.";
    return;
  }

  let currentReport;
  try {
    ({ currentReport } = await chrome.storage.local.get("currentReport"));
  } catch {
    propertyAddress.textContent = "Could not load the saved report";
    propertySource.textContent = "Close this tab and create the report again from the popup.";
    return;
  }

  if (!currentReport?.address) {
    propertyAddress.textContent = "No property selected";
    propertySource.textContent = "Open the extension and enter an address to create a report.";
    return;
  }

  const reportAddress = cleanReportAddress(currentReport.address);
  propertyAddress.textContent = `Buyer's Agent Due-Diligence Brief: ${reportAddress}`;
  const createdAt = new Date(currentReport.createdAt);
  const formattedDate = Number.isNaN(createdAt.valueOf())
    ? ""
    : createdAt.toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
  propertySource.textContent = [
    currentReport.state ? `${stateNames[currentReport.state]} | Overall Risk Rating: MODERATE — Live verification required` : "Jurisdiction not identified",
    currentReport.sourceHost ? `Listing: ${currentReport.sourceHost}` : "Address entered manually",
    formattedDate ? `Created ${formattedDate}` : ""
  ].filter(Boolean).join(" · ");

  renderSummary(currentReport);
  renderMatrix(currentReport);
  renderInfrastructure(currentReport);
  renderSuburb(currentReport);
  renderValuation(currentReport);
  renderSources(currentReport);
  if (currentReport.state === "QLD") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run Queensland parcel check";
    liveCheckDetail.textContent = "Match the address to a DCDB parcel and local authority, then query statewide FloodCheck study areas, selected state overlays, mapped easement parcels and school catchments. Use the matched council's portals for local zoning and property-level flood checks; postcodes are not council boundaries.";
  } else if (currentReport.state === "WA") {
    liveCheckButton.textContent = "Run authoritative WA check";
    liveCheckDetail.textContent = "WA pilot: match the Landgate simplified parcel, then query the DFES Bush Fire Prone Areas property layer.";
  } else if (currentReport.state === "NSW") {
    liveCheckButton.textContent = "Run NSW planning check";
    liveCheckDetail.textContent = "NSW pilot: geocode the address and query the NSW principal zoning, lot-size, height and heritage layers.";
  } else if (currentReport.state === "VIC") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run Victorian parcel and planning check";
    liveCheckDetail.textContent = "VicPlan pilot: match an exact address and active property to one current cadastral parcel, then screen selected planning, bushfire and heritage layers. Title, local flood information and council controls still require confirmation.";
  } else if (currentReport.state === "TAS") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run Tasmania parcel check";
    liveCheckDetail.textContent = "Tasmania pilot: match an exact LIST address record to a unique private cadastral parcel, then query selected planning, flood, heritage, natural-values and utility layers. Flood NoData is not a clearance; school intake, bushfire, current title and council confirmation remain manual.";
  } else if (currentReport.state === "SA") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run South Australia planning check";
    liveCheckDetail.textContent = "SA pilot: match an exact address, resolve its valuation to a SAPPA planning PID, and retrieve Planning and Design Code zone, subzone, overlays and variations. Parcel geometry, title, utilities and wider natural-values checks remain separate.";
  } else if (currentReport.state === "NT") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run NT parcel check";
    liveCheckDetail.textContent = "NT pilot: require one exact NR Maps cadastre address and parcel, then query selected storm-surge, fire-zone, parks/reserves, wetlands and conservation layers. The cadastral planning code is indicative only; riverine flood, heritage, title, bushfire risk and current planning controls require separate verification.";
  } else if (currentReport.state === "ACT") {
    liveCheckButton.disabled = false;
    liveCheckButton.textContent = "Run ACT block and overlay check";
    liveCheckDetail.textContent = "ACT pilot: match one exact ACTmapi address to an eligible block and use registered unit geometry when available. If no unit footprint is returned, selected overlays are labelled as parent-block context only. ACTmapi does not verify postcodes; map results do not replace the deposited plan, title, flood assessment or BAL advice.";
  } else {
    liveCheckButton.disabled = true;
    liveCheckButton.textContent = "Run state check";
    liveCheckDetail.textContent = "Select or detect an Australian state to enable its live check.";
  }
}

document.querySelector("#print-button").addEventListener("click", () => window.print());
liveCheckButton.addEventListener("click", async () => {
  const { currentReport } = await chrome.storage.local.get("currentReport");
  if (!currentReport) return;
  if (currentReport.state === "QLD") await runLiveQLDChecks(currentReport);
  if (currentReport.state === "WA") await runLiveWAChecks(currentReport);
  if (currentReport.state === "NSW") await runLiveNSWChecks(currentReport);
  if (currentReport.state === "VIC") await runLiveVICChecks(currentReport);
  if (currentReport.state === "TAS") await runLiveTASChecks(currentReport);
  if (currentReport.state === "SA") await runLiveSAChecks(currentReport);
  if (currentReport.state === "NT") await runLiveNTChecks(currentReport);
  if (currentReport.state === "ACT") await runLiveACTChecks(currentReport);
});
loadReport();
