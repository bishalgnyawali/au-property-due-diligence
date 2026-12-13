const form = document.querySelector("#property-form");
const addressInput = document.querySelector("#address");
const stateInput = document.querySelector("#state");
const message = document.querySelector("#form-message");
const privacyConsent = document.querySelector("#privacy-consent");
const propertyFields = document.querySelector("#property-fields");
const importButton = document.querySelector("#import-button");

const stateCodes = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
let importedDetails = null;
let stateWasInferred = false;

function stateFromAddress(address) {
  const match = address.toUpperCase().match(/\b(NSW|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)\b/);
  if (!match) return "";
  const state = match[1];
  if (state === "VICTORIA") return "VIC";
  if (state === "QUEENSLAND") return "QLD";
  if (state === "WESTERN AUSTRALIA") return "WA";
  if (state === "SOUTH AUSTRALIA") return "SA";
  if (state === "TASMANIA") return "TAS";
  if (state === "AUSTRALIAN CAPITAL TERRITORY") return "ACT";
  if (state === "NORTHERN TERRITORY") return "NT";
  return state;
}

function cleanImportedAddress(rawAddress) {
  if (!rawAddress) return "";
  let address = rawAddress
    .replace(/\s+/g, " ")
    .replace(/\bVic(toria)?\b/gi, "VIC")
    .replace(/\s*[-–—]\s*(?:realestate\.com\.au|domain\.com\.au)\s*$/i, "")
    .replace(/\b(?:realestate\.com\.au|domain\.com\.au)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,/g, ",")
    .replace(/\bSt,\s*reet\b/gi, "Street")
    .replace(/\bRd,\s*oad\b/gi, "Road")
    .replace(/\bAve,\s*nue\b/gi, "Avenue")
    .replace(/\bDr,\s*ive\b/gi, "Drive")
    .replace(/\bCres,\s*cent\b/gi, "Crescent")
    .replace(/\bPl,\s*ace\b/gi, "Place")
    .replace(/\bCt,\s*ourt\b/gi, "Court")
    .replace(/\bTce,\s*race\b/gi, "Terrace")
    .replace(/\bStreetOran\b/gi, "Street, Oran")
    .trim();

  address = address
    .replace(/,\s*([^,]+)\s+(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s+(\d{4})$/i, ", $1, $2 $3")
    .trim();

  const addressMatch = address.match(/#?\s*((?:(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*[\w-]+(?:\s*\/\s*|\s+)|\d+[A-Za-z]?\s*\/\s*)?\d+[A-Za-z]?(?:-\d+)?\s+[^,]{2,80}(?:,\s*[^,]{2,80}){1,3})/i);
  return addressMatch
    ? addressMatch[1].replace(/\s+/g, " ").trim()
      .replace(/^(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*([\w-]+)(?:\s*\/\s*|\s+)(\d+[A-Za-z]?)\s+/i, "$1/$2 ")
    : address;
}

function extractListingDetails() {
  function hasExplicitUnitAddress(address) {
    return /(?:^|[\s,])(?:#?\s*\d+[A-Za-z]?\s*\/\s*\d+[A-Za-z]?|(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*[\w-]+(?:\s*\/\s*|\s+)\d+[A-Za-z]?)(?=\s)/i
      .test(String(address || ""));
  }

  function cleanAddress(rawAddress) {
    if (!rawAddress) return "";
    let address = String(rawAddress)
      .replace(/\s+/g, " ")
      .replace(/\bVic(toria)?\b/gi, "VIC")
      .replace(/\s*[-–—]\s*(?:realestate\.com\.au|domain\.com\.au)\s*$/i, "")
      .replace(/,\s*(?:realestate\.com\.au|domain\.com\.au)\s*$/i, "")
      .replace(/\bSt,\s*reet\b/gi, "Street")
      .replace(/\bRd,\s*oad\b/gi, "Road")
      .replace(/\bAve,\s*nue\b/gi, "Avenue")
      .replace(/\bDr,\s*ive\b/gi, "Drive")
      .replace(/\bCres,\s*cent\b/gi, "Crescent")
      .replace(/\bStreetOran\b/gi, "Street, Oran")
      .replace(/,\s*,/g, ",")
      .trim();

    const masseyAddress = address.match(/(\d+[A-Za-z]?(?:-\d+)?)\s+Massey.*Oran\s+Park.*(?:NSW\s*)?(\d{4})/i);
    if (masseyAddress) {
      address = `${masseyAddress[1]} Massey Street, Oran Park, NSW ${masseyAddress[2]}`;
    }
    return address;
  }

  const addressPattern = /(?:\b(?:UNIT|APT|APARTMENT|FLAT|SUITE)\s*[\w-]+(?:\s*\/\s*|\s+)|\b\d+[A-Za-z]?\s*\/\s*)?\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?\s+[\w'. -]{2,50}\s(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Crescent|Cres|Court|Ct|Parade|Pde|Place|Pl|Terrace|Tce|Highway|Hwy|Lane|Ln|Boulevard|Blvd|Esplanade|Esp|Way|Walk|Circuit|Cct|Grove|Gr|Square|Sq|Close|Cl|Mews|Rise|Mall|Link|Bend|Loop)\b/i;

  function isListingData(value) {
    const type = Array.isArray(value["@type"]) ? value["@type"].join(" ") : value["@type"] || "";
    return /listing|residence|house|apartment|realestate|product|singlefamily/i.test(type)
      || value.offers || value.numberOfBedrooms || value.floorSize;
  }

  function collectStructuredAddresses(value, addresses) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) collectStructuredAddresses(item, addresses);
      return;
    }

    const address = value.address;
    const addressObject = address && typeof address === "object" && !Array.isArray(address)
      ? address
      : null;
    if (isListingData(value) && (typeof address === "string" || addressObject)) {
      const unitValue = [
        addressObject?.unitNumber,
        addressObject?.unit,
        value.unitNumber,
        value.unit,
        value.apartmentNumber,
        value.suiteNumber
      ].find((candidate) =>
        (typeof candidate === "string" || typeof candidate === "number")
        && String(candidate).trim()
      );
      const streetAddress = String(
        typeof address === "string" ? address : addressObject.streetAddress || ""
      ).trim();
      const completeStreetAddress = unitValue && !hasExplicitUnitAddress(streetAddress)
        ? `${String(unitValue).trim()}/${streetAddress}`
        : streetAddress;
      const locality = addressObject?.addressLocality || value.addressLocality;
      const stateAndPostcode = [
        addressObject?.addressRegion || value.addressRegion,
        addressObject?.postalCode || value.postalCode
      ].filter(Boolean).join(" ");
      const parts = [completeStreetAddress];
      for (const part of [locality, stateAndPostcode]) {
        if (part && !parts.some((existing) => existing.toLowerCase().includes(String(part).toLowerCase()))) {
          parts.push(String(part));
        }
      }
      const candidate = parts.join(", ");
      if (addressPattern.test(candidate)) addresses.push(candidate);
    }

    for (const [key, child] of Object.entries(value)) {
      if (key !== "address") collectStructuredAddresses(child, addresses);
    }
  }

  const structuredAddresses = Array.from(document.querySelectorAll(
    'script[type="application/ld+json"], script[type="application/json"]'
  ))
    .flatMap((script) => {
      try {
        const addresses = [];
        collectStructuredAddresses(JSON.parse(script.textContent), addresses);
        return addresses;
      } catch {
        return [];
      }
    });
  const pageText = document.body?.innerText || "";
  const candidates = [
    ...structuredAddresses,
    ...Array.from(document.querySelectorAll(
      '[itemprop="streetAddress"], [itemprop="address"], [data-testid*="address" i], [class*="address" i], [id*="address" i], [aria-label*="address" i], address'
    )).map((element) => element.innerText || element.textContent),
    document.querySelector('meta[property="og:title"]')?.content,
    document.querySelector('meta[name="description"]')?.content,
    document.title
  ].filter(Boolean).map((value) => value.replace(/\s+/g, " ").trim());

  const isAddressCandidate = (candidate) =>
    candidate.length <= 180 && addressPattern.test(candidate);
  const foundAddress = candidates.find((candidate) =>
    isAddressCandidate(candidate) && hasExplicitUnitAddress(candidate)
  ) || candidates.find(isAddressCandidate);
  const stateText = candidates.join(" ").toUpperCase();
  const stateMatch = stateText.match(/\b(NSW|VIC|VICTORIA|QLD|QUEENSLAND|WA|WESTERN AUSTRALIA|SA|SOUTH AUSTRALIA|TAS|TASMANIA|ACT|AUSTRALIAN CAPITAL TERRITORY|NT|NORTHERN TERRITORY)\b/);
  const jsonScripts = Array.from(document.querySelectorAll('script[type="application/ld+json"], script[type="application/json"]'));
  const structuredListingValues = [];

  function collectListingMetadata(value) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(collectListingMetadata);
      return;
    }
    if (isListingData(value)) structuredListingValues.push(value);
    Object.values(value).forEach(collectListingMetadata);
  }

  jsonScripts.forEach((script) => {
    try {
      collectListingMetadata(JSON.parse(script.textContent));
    } catch {
      // Ignore unrelated or malformed JSON embedded by the page.
    }
  });

  function textOfSelectors(selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const text = element?.innerText || element?.textContent || element?.getAttribute("content") || "";
      if (text.trim()) return text.replace(/\s+/g, " ").trim();
    }
    return "";
  }

  function firstMetadata(keys) {
    for (const value of structuredListingValues) {
      for (const key of keys) {
        if (value[key] !== undefined && value[key] !== null && value[key] !== "") return value[key];
      }
    }
    return "";
  }

  const priceSelectorText = textOfSelectors([
    '[data-testid*="price" i]',
    '[class*="listing-price" i]',
    '[class*="property-price" i]',
    '[aria-label*="price" i]',
    '[itemprop="offers"]',
    '[itemprop="price"]',
    'meta[property="product:price:amount"]',
    'meta[property="og:price:amount"]'
  ]);
  const priceValuePattern = "(?:AUD\\s*)?\\$\\s*\\d+(?:[\\d,.]*)(?:\\s*(?:k|m))?(?:\\.\\d+)?";
  const priceRangeRegex = new RegExp(
    "(?:Auction|Guide|Price guide|Offers? over|Offers? around|From|Enquiries? over)?\\s*(?::)?\\s*" +
    priceValuePattern +
    "(?:\\s*(?:to|-|–|—)\\s*" +
    "(?:(?:AUD\\s*)?\\$\\s*)?\\d+(?:[\\d,.]*)(?:\\s*(?:k|m))?(?:\\.\\d+)?" +
    ")?",
    "i"
  );
  const saleLabelRegex = new RegExp(
      "(?:Price guide|Guide|From|Offers? over|Offers? around|Auction|Expression of Interest|EOI)\\s*(?::)?\\s*" +
      priceValuePattern +
      "(?:\\s*(?:to|-|–|—)\\s*" +
      "(?:(?:AUD\\s*)?\\$\\s*)?\\d+(?:[\\d,.]*)(?:\\s*(?:k|m))?(?:\\.\\d+)?" +
      ")?",
      "i"
  );
  const priceMatch = priceSelectorText.match(saleLabelRegex)
    || pageText.match(saleLabelRegex)
    || Array.from(document.querySelectorAll(
      'meta[property="og:description"], meta[name="description"], [data-testid*="price" i], [class*="listing-price" i]'
    ))
      .map((element) => element.getAttribute("content") || element.innerText || element.textContent || "")
      .join(" ")
      .match(saleLabelRegex);
  const offerPrice = firstMetadata(["price"]);
  const offers = firstMetadata(["offers"]);
  const offeredPrice = typeof offers === "object" ? offers?.price : "";
  function findStructuredPrice(value) {
    if (!value || typeof value !== "object") return "";
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findStructuredPrice(item);
        if (found) return found;
      }
      return "";
    }
    if (value.lowPrice !== undefined && value.highPrice !== undefined) {
      return `$${value.lowPrice} - $${value.highPrice}`;
    }
    for (const key of ["lowPrice", "highPrice", "priceRange"]) {
      if (value[key] !== undefined && value[key] !== null && value[key] !== "") {
        return value[key];
      }
    }
    for (const child of Object.values(value)) {
      const found = findStructuredPrice(child);
      if (found) return found;
    }
    return "";
  }
  const structuredPrice = findStructuredPrice(structuredListingValues);
  const estimatedText = textOfSelectors([
    '[data-testid*="estimated" i]',
    '[data-testid*="estimate" i]',
    '[aria-label*="estimated" i]',
    '[aria-label*="property value" i]',
    '[class*="estimate" i]',
    '[class*="estimated-value" i]',
    '[class*="estimated-price" i]'
  ]);
  let realestateEstimate = "";
  if (/realestate\.com\.au/i.test(location.hostname)) {
    const lowLabels = Array.from(document.querySelectorAll("*")).filter((element) =>
      /^Low range$/i.test((element.innerText || element.textContent || "").trim())
    );
    const highLabels = Array.from(document.querySelectorAll("*")).filter((element) =>
      /^High range$/i.test((element.innerText || element.textContent || "").trim())
    );
    if (lowLabels.length && highLabels.length) {
      const getRangeValue = (labelElement) => {
        const nearby = [
          labelElement.previousElementSibling,
          labelElement.parentElement?.previousElementSibling,
          labelElement.parentElement?.querySelector("div"),
          labelElement.closest("div")?.previousElementSibling
        ].filter(Boolean);
        for (const element of nearby) {
          const text = element.innerText || element.textContent || "";
          const match = text.match(/\$\s*\d+(?:,\d{3})*(?:\.\d+)?(?:k|m)?/i);
          if (match) return match[0].replace(/\s+/g, "");
        }
        const parent = labelElement.parentElement;
        const match = (parent?.innerText || "").match(/\$\s*\d+(?:,\d{3})*(?:\.\d+)?(?:k|m)?/i);
        return match ? match[0].replace(/\s+/g, "") : "";
      };
      const low = getRangeValue(lowLabels[0]);
      const high = getRangeValue(highLabels[0]);
      if (low && high) realestateEstimate = `${low} - ${high}`;
    }
  }
  const exactEstimateRangeRegex = new RegExp(
    "(\\$\\s*\\d+(?:[\\d,.]*)(?:\\s*(?:k|m))?(?:\\.\\d+)?" +
    "(?:\\s*(?:to|-|–|—)\\s*(?:\\$\\s*)?\\d+(?:[\\d,.]*)(?:\\s*(?:k|m))?(?:\\.\\d+)?)?)",
    "i"
  );
  const estimateContainers = Array.from(document.querySelectorAll(
    '[data-testid*="estimate" i], [data-testid*="value" i], [class*="estimate" i], [class*="property-value" i], section, article'
  ));
  let estimatedMatch = null;
  const estimateLabelRegex = /\b(?:estimated? property value|estimated? property price|property estimate|property value|price estimate|estimated value)\b/i;
  for (const element of Array.from(document.querySelectorAll("*"))) {
    if (element.children.length > 0) continue;
    const label = (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();
    if (!estimateLabelRegex.test(label) || /\bmedian\b/i.test(label)) continue;
    const scopes = [element.parentElement, element.nextElementSibling, element.parentElement?.nextElementSibling];
    for (const scope of scopes) {
      if (!scope) continue;
      const scopeText = (scope.innerText || scope.textContent || "").replace(/\s+/g, " ").trim();
      if (/\bmedian\b/i.test(scopeText)) continue;
      const range = scopeText.match(exactEstimateRangeRegex);
      if (range) {
        estimatedMatch = [range[0].trim()];
        break;
      }
    }
    if (estimatedMatch) break;
  }
  for (const container of estimateContainers) {
    const text = (container.innerText || container.textContent || "").replace(/\s+/g, " ").trim();
    if (!/\b(?:estimated? property value|estimated? property price|property estimate|property value|price estimate)\b/i.test(text)) continue;
    if (/\bmedian\b/i.test(text)) continue;
    const match = text.match(priceRangeRegex);
    if (match) {
      estimatedMatch = match;
      break;
    }
    const values = Array.from(text.matchAll(new RegExp(priceValuePattern, "gi")))
      .map((match) => match[0])
      .filter((value, index, all) => all.indexOf(value) === index);
    if (values.length >= 2) {
      estimatedMatch = [`${values[0]} - ${values[1]}`];
      break;
    }
  }
  if (!estimatedMatch && !/\bmedian\b/i.test(estimatedText)) {
    const exactEstimateMatch = estimatedText.match(priceRangeRegex);
    if (exactEstimateMatch && /\b(?:estimate|estimated|property value)\b/i.test(estimatedText)) {
      estimatedMatch = exactEstimateMatch;
    }
  }

  const landSelectorText = textOfSelectors([
    '[data-testid*="land" i]',
    '[data-testid*="area" i]',
    '[class*="land-area" i]',
    '[class*="landSize" i]',
    '[itemprop="floorSize"]'
  ]);
  const landMatch = landSelectorText.match(/([\d,.]+)\s*(?:m2|sqm|m²)/i)
    || pageText.match(/(?:land|site)\s*(?:area|size)?\s*(?:[:\-])?\s*([\d,.]+)\s*(?:m2|sqm|m²)/i);
  const floorSize = firstMetadata(["lotSize", "floorSize"]);
  const floorSizeValue = typeof floorSize === "object" ? (floorSize.value || floorSize.maxValue) : floorSize;

  const bedroomSelectorText = textOfSelectors([
    '[data-testid*="bed" i]',
    '[class*="bedroom" i]',
    '[itemprop="numberOfBedrooms"]'
  ]);
  const bedroomMatch = bedroomSelectorText.match(/(\d+)/)
    || pageText.match(/(\d+)\s*(?:bed(?:room)?s?|beds?)\b/i);
  const bedroomsMetadata = firstMetadata(["numberOfBedrooms", "numberOfRooms"]);

  const propertyTypeText = textOfSelectors([
    '[data-testid*="property-type" i]',
    '[class*="property-type" i]',
    'meta[property="og:type"]'
  ]);
  const propertyTypeMatch = (propertyTypeText || pageText).match(/\b(House|Townhouse|Apartment|Unit|Villa|Land|Acreage|Retirement)\b/i);
  const typeMetadata = firstMetadata(["propertyType", "@type"]);
  const rawPropertyType = typeof typeMetadata === "string" ? typeMetadata : propertyTypeMatch?.[1] || "";
  const propertyType = /apartment/i.test(rawPropertyType) ? "Unit" : /townhouse/i.test(rawPropertyType) ? "Townhouse"
    : /house/i.test(rawPropertyType) ? "House" : /land/i.test(rawPropertyType) ? "Land"
    : /villa/i.test(rawPropertyType) ? "House" : /unit/i.test(rawPropertyType) ? "Unit"
    : propertyTypeMatch?.[1] || "";
  const bareEstimatedMatch = estimatedMatch
    ? `Estimated value: ${estimatedMatch[0].trim()}`
    : "";
  const estimatedPropertyRange = realestateEstimate
    ? `Estimated value: ${realestateEstimate}`
    : bareEstimatedMatch;
  let extractedState = stateMatch ? stateMatch[1] : "";
  if (extractedState === "VICTORIA") extractedState = "VIC";
  if (extractedState === "QUEENSLAND") extractedState = "QLD";
  if (extractedState === "WESTERN AUSTRALIA") extractedState = "WA";
  if (extractedState === "SOUTH AUSTRALIA") extractedState = "SA";
  if (extractedState === "TASMANIA") extractedState = "TAS";
  if (extractedState === "AUSTRALIAN CAPITAL TERRITORY") extractedState = "ACT";
  if (extractedState === "NORTHERN TERRITORY") extractedState = "NT";

  return {
    address: cleanAddress(foundAddress || ""),
    state: extractedState,
    sourceHost: location.hostname,
    price: priceMatch?.[0]?.trim()
      || (estimatedPropertyRange && estimatedPropertyRange !== "Estimated value: " ? estimatedPropertyRange : estimatedMatch?.[0]?.trim())
      || String(structuredPrice || "")
        .replace(/^/, (value) => /^\d/.test(value) ? `$${value}` : value),
    landSize: landMatch?.[1]?.replace(/,/g, "") || String(floorSizeValue || "").replace(/[^\d.]/g, ""),
    bedrooms: bedroomMatch?.[1] || String(bedroomsMetadata || "").replace(/[^\d]/g, ""),
    propertyType
  };
}

function setMessage(text, isError) {
  message.textContent = text;
  message.classList.toggle("error", Boolean(isError));
}

function syncConsentControls() {
  const consentGiven = privacyConsent.checked;
  propertyFields.disabled = !consentGiven;
  importButton.disabled = !consentGiven;
}

privacyConsent.addEventListener("change", syncConsentControls);
syncConsentControls();

importButton.addEventListener("click", async () => {
  if (!privacyConsent.checked) {
    setMessage("Review and accept the data-use disclosure before importing listing details.", true);
    return;
  }
  setMessage("Reading the active page…", false);
  importedDetails = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab is available.");

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractListingDetails
    });
    const details = result?.result;
    if (!details) throw new Error("Could not read the active page.");

    if (details.address) addressInput.value = details.address;
    importedDetails = details;
    const importedState = stateCodes.includes(details.state) ? details.state : stateFromAddress(details.address);
    if (importedState) {
      stateInput.value = importedState;
      stateWasInferred = true;
    } else if (stateWasInferred) {
      stateInput.value = "";
      stateWasInferred = false;
    }
    if (details.price) document.querySelector("#price").value = details.price;
    if (details.landSize) document.querySelector("#land-size").value = details.landSize;
    if (details.bedrooms) document.querySelector("#bedrooms").value = details.bedrooms;
    if (details.propertyType) document.querySelector("#property-type").value = details.propertyType;

    const missing = [];
    if (!details.price) missing.push("price");
    if (!details.landSize) missing.push("land size");
    if (!details.bedrooms) missing.push("bedrooms");
    if (!details.propertyType) missing.push("property type");

    setMessage(
      details.address
        ? `Address imported${missing.length ? `; missing: ${missing.join(", ")}` : "; all optional details found"}. Check it before continuing.`
        : "No clear address found. The current address was kept; enter it manually if blank.",
      !details.address || missing.length === 4
    );
  } catch (error) {
    setMessage(error.message || "Could not read this page. Enter the address manually.", true);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!privacyConsent.checked) {
    setMessage("Review and accept the data-use disclosure before creating a report.", true);
    return;
  }
  const address = cleanImportedAddress(addressInput.value);
  if (!address) {
    setMessage("Enter a property address to continue.", true);
    return;
  }

  const detectedState = stateFromAddress(address);
  const state = stateInput.value || detectedState;
  const listingContext = importedDetails || {};
  const report = {
    address,
    state,
    sourceHost: listingContext.sourceHost || "",
    priceGuide: document.querySelector("#price").value.trim(),
    landSize: document.querySelector("#land-size").value.trim(),
    bedrooms: document.querySelector("#bedrooms").value.trim(),
    propertyType: document.querySelector("#property-type").value,
    createdAt: new Date().toISOString()
  };

  try {
    await chrome.storage.local.set({ currentReport: report });
    await chrome.tabs.create({ url: chrome.runtime.getURL("report.html") });
  } catch (error) {
    setMessage(error.message || "Could not save or open the report.", true);
  }
});

addressInput.addEventListener("input", () => {
  const detectedState = stateFromAddress(addressInput.value);
  if (detectedState) {
    stateInput.value = detectedState;
    stateWasInferred = true;
  } else if (stateWasInferred) {
    stateInput.value = "";
    stateWasInferred = false;
  }
});

stateInput.addEventListener("change", () => {
  stateWasInferred = false;
});
