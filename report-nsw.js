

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
  liveCheckTitle.textContent = "Running NSW Planning Checks";
  liveCheckDetail.textContent = "Geocoding the address before checking NSW planning layers.";
  try {
    const queryAddress = [
      `${parsedAddress.number} ${parsedAddress.street}`,
      parsedAddress.locality,
      "NSW",
      parsedAddress.postcode
    ].filter(Boolean).join(", ");
    const geocodeUrl = new URL("https://nominatim.openstreetmap.org/search");
    geocodeUrl.search = new URLSearchParams({
      format: "jsonv2",
      countrycodes: "au",
      addressdetails: "1",
      limit: "5",
      q: queryAddress
    }).toString();
    const response = await fetch(geocodeUrl, { headers: { "Accept-Language": "en-AU" } });
    if (!response.ok) throw new Error(`NSW geocoding query returned HTTP ${response.status}`);
    const locations = await response.json();
    const exactLocation = locations.find((location) => {
      const locationAddress = location.address || {};
      return String(locationAddress.state || "").toUpperCase().includes("NEW SOUTH WALES")
        && (!parsedAddress.postcode || String(locationAddress.postcode || "") === parsedAddress.postcode);
    });
    if (!exactLocation) {
      liveCheckTitle.textContent = "NSW address match not confirmed";
      liveCheckDetail.textContent = "The address could not be matched to a NSW location with the entered postcode. No planning layers were queried; verify the address in the NSW Planning Portal.";
      return;
    }

    liveCheckTitle.textContent = "NSW location matched — planning verification required";
    liveCheckDetail.textContent = `The address geocoded to ${Number(exactLocation.lat).toFixed(5)}, ${Number(exactLocation.lon).toFixed(5)}. The original NSW layer-query implementation was not recoverable; no planning overlays were queried. Verify zoning, heritage, minimum lot size and building height in the NSW Planning Portal.`;
    riskMatrix.querySelectorAll("tr").forEach((row) => {
      if (["Planning Zone", "Heritage / Character", "Zoning Development Potential"].includes(row.dataset.category)) {
        row.querySelector(".matrix-status").textContent = "VERIFY ON NSW PORTAL";
      }
    });
  } catch (error) {
    liveCheckTitle.textContent = "NSW live check unavailable";
    liveCheckDetail.textContent = `${error.message}. Verify the address and planning controls in the NSW Planning Portal.`;
  } finally {
    liveCheckButton.disabled = false;
  }
}
