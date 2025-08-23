// server.js
// UPS Shipping Quote API (Express + Axios)
// Env needed: UPS_CLIENT_ID, UPS_CLIENT_SECRET, UPS_SHIPPER_NUMBER, ORIGIN_POSTAL, ORIGIN_COUNTRY, ORIGIN_STATE, GEONAMES_USERNAME

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const axios = require('axios');

dotenv.config();

const app = express();
app.use(cors());           // tighten for prod, e.g., cors({ origin: ['https://your-site.com'] })
app.use(express.json());   // JSON request bodies

// ----- ENV -----
const {
  PORT = 3000,
  UPS_CLIENT_ID,
  UPS_CLIENT_SECRET,
  UPS_SHIPPER_NUMBER,
  ORIGIN_POSTAL,
  ORIGIN_COUNTRY = 'CA',
  ORIGIN_STATE,
  GEONAMES_USERNAME,
} = process.env;

// ----- STATIC CATALOGS (from your sheet/script) -----
// size: 'small' | 'medium' | 'large'
const PRODUCT_PRESETS = {
  "TSR1 RB": { desc: "Roller Bearings",              length: 13, width: 16, height: 3,  weight: 2,  signature: false, size: 'small'  },
  "TSR1 FA": { desc: "Foot Pedals",                  length: 13, width: 16, height: 4,  weight: 2,  signature: false, size: 'medium' },
  "TSR1 FS": { desc: "Foot Straps",                  length: 13, width: 16, height: 4,  weight: 2,  signature: false, size: 'small'  },
  "TSR1 RM": { desc: "Resistance Motor",             length: 13, width: 16, height: 3,  weight: 5,  signature: false, size: 'medium' },
  "ATS1":    { desc: "Screen ATS1",                  length: 24, width: 6,  height: 18, weight: 16, signature: true,  size: 'large'  },
  "ATS2":    { desc: "Screen ATS2",                  length: 24, width: 6,  height: 18, weight: 16, signature: true,  size: 'large'  },
  "ATS3":    { desc: "Screen ATS3",                  length: 24, width: 6,  height: 18, weight: 16, signature: true,  size: 'large'  },
  "ATS4":    { desc: "Screen ATS4",                  length: 25, width: 7,  height: 17, weight: 16, signature: true,  size: 'large'  },
  "ATS5":    { desc: "Screen ATS5",                  length: 25, width: 7,  height: 17, weight: 16, signature: true,  size: 'large'  },
  "BTS4":    { desc: "Screen BTS4",                  length: 25, width: 7,  height: 17, weight: 16, signature: true,  size: 'large'  },
  "TSR1 BR": { desc: "Return Spring",     length: 8,  width: 8,  height: 8,  weight: 8,  signature: false, size: 'large'  },
  // "2 TSR1 BR": REMOVED
  "ISR/TSR - HW Stopper & TSR - HW73": { desc: "Rod & Stoppers", length: 11, width: 8, height: 3, weight: 2, signature: false, size: 'small' },
  "TSR1 PA": { desc: "Power Adapter",                length: 8,  width: 2,  height: 6,  weight: 2,  signature: false, size: 'medium' },
  "APLY":    { desc: "AvironPlay",                   length: 6,  width: 7,  height: 3,  weight: 1,  signature: false, size: 'small'  },
  "QAR":     { desc: "Rower Quick Adjust Remote",    length: 13, width: 16, height: 4,  weight: 1,  signature: false, size: 'medium' },
};

const SERVICE_OPTIONS = {
  "11": "UPS Standard",
  "08": "UPS Expedited",
  "01": "UPS Express",
  "07": "UPS Worldwide Express",
  "65": "UPS Worldwide Saver",
  "54": "UPS Worldwide Express Plus",
  "13": "UPS Express Saver",
};

// Max quantities **per package** (from your sheet)
const MAX_PER_PKG = {
  "TSR1 RB": 6,                       // 6 pairs
  "TSR1 FA": 1,                       // 1 pair
  "TSR1 FS": 6,                       // 6 pairs
  "TSR1 RM": 1,
  "TSR1 PA": 1,
  "ISR/TSR - HW Stopper & TSR - HW73": 6, // 6 sets
  "ATS1": 1, "ATS2": 1, "ATS3": 1, "ATS4": 1, "ATS5": 1, "BTS4": 1,
  "1 TSR1 BR": 1,
  // "2 TSR1 BR": REMOVED
};

// ---- RULES (served to the UI for popovers/modals) ----
const RULES = {
  postalTips: {
    US: "Use 5-digit ZIP (e.g., 98645).",
    CA: "Use a 6-character postal code with or without a space (e.g., M4A 2N7).",
  },
  signature: {
    autoForProducts: ["ATS1","ATS2","ATS3","ATS4","ATS5","BTS4"],
    note: "Signature required for screen shipments.",
  },
  serviceReference: {
    CA: [
      { code: "11", name: "UPS Standard", eta: "5–7 business days" },
      { code: "08", name: "UPS Expedited", eta: "3–5 business days" },
      { code: "13", name: "UPS Express Saver", eta: "Next business day (typically by 12 noon)" },
      { code: "01", name: "UPS Express",   eta: "Next business day (typically by 10:30am)" },
    ],
    "CA→US": [
      { code: "11", name: "UPS Standard", eta: "5–7 business days" },
      { code: "08", name: "Worldwide Expedited", eta: "3–5 business days" },
      { code: "07", name: "Worldwide Express",   eta: "1–3 business days" },
      { code: "65", name: "Worldwide Saver",     eta: "1 business day" },
      { code: "54", name: "Worldwide Express Plus", eta: "1 business day" },
    ],
    "CA→INTL": [
      { code: "08", name: "Worldwide Expedited", eta: "3–5 business days" },
      { code: "07", name: "Worldwide Express",   eta: "1–3 business days" },
      { code: "65", name: "Worldwide Saver",     eta: "1 business day" },
      { code: "54", name: "Worldwide Express Plus", eta: "Earliest delivery" },
    ],
  },
  maxPerPackage: [
    { item: "TSR1 RB", qty: 6, note: "6 pairs" },
    { item: "TSR1 FA", qty: 1, note: "1 pair" },
    { item: "TSR1 FS", qty: 6, note: "6 pairs" },
    { item: "ATSX",    qty: 1, note: "1 screen" },
    { item: "TSR1 PA", qty: 1 },
    { item: "TSR1 RM", qty: 1 },
    { item: "ROD_SET", qty: 6, note: "6 sets (1 rod + 2 stoppers/set)" },
  ],
  combinationRules: [
    "If an order mixes large + small items, use the large package’s rate.",
    "If quantity exceeds the max per package, split into multiple packages (+$4 per extra package).",
  ]
};

// ----- UTILITIES -----
function normalizeCAPostal(pc) {
  const raw = String(pc || '').toUpperCase().replace(/\s+/g, '');
  if (raw.length === 6) return `${raw.slice(0, 3)} ${raw.slice(3)}`;
  return String(pc || '');
}
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

// UPS OAuth token cache
let upsToken = null;
let upsTokenExpiry = 0;

async function getUPSToken() {
  const now = Date.now();
  if (upsToken && now < upsTokenExpiry - 30_000) return upsToken;

  const body = new URLSearchParams({ grant_type: 'client_credentials' }).toString();
  const auth = Buffer.from(`${UPS_CLIENT_ID}:${UPS_CLIENT_SECRET}`).toString('base64');

  const { data } = await axios.post(
    'https://onlinetools.ups.com/security/v1/oauth/token',
    body,
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${auth}` }, timeout: 15_000 }
  );
  upsToken = data.access_token;
  upsTokenExpiry = now + (data.expires_in || 300) * 1000;
  return upsToken;
}

// ---- surcharge calculator (rule-of-thumb) ----
// 1..max-per-package => 1 package => no surcharge
// >max-per-package   => extra packages => +$4 each
// DEFAULT MAX (if SKU not listed) = 1  ✅
function computeRuleSurcharge({ productKey, size, quantity }) {
  const q = Math.max(1, parseInt(quantity || 1, 10));
  const max = (productKey in MAX_PER_PKG) ? MAX_PER_PKG[productKey] : 1;

  const packages = Math.ceil(q / max);
  const surcharge = Math.max(0, packages - 1) * 4;

  let rule, details;
  if (size === 'large') {
    rule = 'large_extra_packages';
    details = `Large item: ${q} item(s), max ${max}/pkg → ${packages} pkg(s).`;
  } else {
    rule = packages > 1 ? 'exceeds_max_split_packages' : 'within_single_package';
    details = packages > 1
      ? `Qty ${q} exceeds max ${max}/pkg → ${packages} pkg(s); +$4 per extra package.`
      : `Qty ${q} within max ${max}/pkg → 1 package; no surcharge.`;
  }
  return { q, max, packages, surcharge, rule, details };
}

// ----- ROUTES -----

// Health
app.get('/', (_req, res) => res.json({ ok: true, service: 'shipping-quote-api' }));

// Meta for frontend selects + rules
app.get('/api/meta', (_req, res) => {
  res.json({ products: PRODUCT_PRESETS, services: SERVICE_OPTIONS, rules: RULES });
});

// State/Province lookup (GeoNames)
app.post('/api/state', async (req, res) => {
  try {
    const { postalCode = '', countryCode = 'CA' } = req.body || {};
    if (!GEONAMES_USERNAME) return res.status(500).json({ error: 'GEONAMES_USERNAME not set' });

    const { data } = await axios.get('http://api.geonames.org/postalCodeLookupJSON', {
      params: { postalcode: String(postalCode).trim(), country: countryCode, username: GEONAMES_USERNAME },
      timeout: 10_000,
    });
    const stateCode = data?.postalcodes?.[0]?.adminCode1 || null;
    res.json({ stateCode });
  } catch (err) {
    console.error('state lookup error', err?.response?.data || err.message);
    res.json({ stateCode: null }); // non-fatal
  }
});

// UPS Rating v2409 (Negotiated)
app.post('/api/rate', async (req, res) => {
  try {
    const {
      productKey,              // which preset user selected (for size/max rules)
      quantity = 1,
      postalCode,
      country = 'CA',
      stateCode,
      length, width, height, weight,
      serviceCode,
      signatureRequired = false,
      residential = true,
    } = req.body || {};

    // Basic validation
    if (!postalCode || !country || !stateCode || !serviceCode)
      return res.status(400).json({ error: 'Missing required fields: postalCode, country, stateCode, serviceCode' });

    const L = num(length), W = num(width), H = num(height), WT = num(weight);
    if (!L || !W || !H || !WT)
      return res.status(400).json({ error: 'Invalid dimensions/weight' });

    if (!UPS_CLIENT_ID || !UPS_CLIENT_SECRET || !UPS_SHIPPER_NUMBER || !ORIGIN_POSTAL || !ORIGIN_STATE)
      return res.status(500).json({ error: 'Server not configured for UPS (missing env)' });

    // Determine size group from productKey if present
    const preset = productKey ? PRODUCT_PRESETS[productKey] : null;
    const size = preset?.size || 'medium';

    const token = await getUPSToken();
    const shipToPostal = country === 'CA' ? normalizeCAPostal(postalCode) : String(postalCode);

    const Shipment = {
      Shipper: {
        Name: 'AVIRON INTERACTIVE INC.',
        ShipperNumber: UPS_SHIPPER_NUMBER,
        Address: { PostalCode: ORIGIN_POSTAL, CountryCode: ORIGIN_COUNTRY, StateProvinceCode: ORIGIN_STATE },
      },
      ShipFrom: {
        Address: { PostalCode: ORIGIN_POSTAL, CountryCode: ORIGIN_COUNTRY, StateProvinceCode: ORIGIN_STATE },
      },
      ShipTo: {
        Address: {
          PostalCode: shipToPostal,
          CountryCode: country,
          StateProvinceCode: stateCode,
          ...(residential ? { ResidentialAddressIndicator: '' } : {}),
        },
      },
      Service: { Code: String(serviceCode) },
      ShipmentRatingOptions: { NegotiatedRatesIndicator: 'Y' },
      Package: [{
        PackagingType: { Code: '02' }, // customer-supplied
        Dimensions: { UnitOfMeasurement: { Code: 'IN' }, Length: String(L), Width: String(W), Height: String(H) },
        PackageWeight: { UnitOfMeasurement: { Code: 'LBS' }, Weight: String(WT) },
      }],
    };

    // Delivery confirmation only for US (apps script logic)
    if (signatureRequired && country === 'US') {
      Shipment.ShipmentServiceOptions = { DeliveryConfirmation: { DCISType: '1' } };
    }

    const payload = {
      RateRequest: {
        Request: { RequestOption: 'Rate', TransactionReference: { CustomerContext: 'Rate Lookup' } },
        Shipment,
      },
    };

    const { data } = await axios.post(
      'https://onlinetools.ups.com/api/rating/v2409/Rate',
      payload,
      { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, timeout: 20_000 }
    );

    const rated = data?.RateResponse?.RatedShipment?.[0];
    const negotiated = rated?.NegotiatedRateCharges?.TotalCharge;
    const standard = rated?.TotalCharges;

    let amount = negotiated?.MonetaryValue ?? standard?.MonetaryValue;
    const currency = negotiated?.CurrencyCode ?? standard?.CurrencyCode ?? 'CAD';

    if (amount == null) {
      console.error('UPS: unexpected response', JSON.stringify(data, null, 2));
      return res.status(502).json({ error: 'No rate returned' });
    }

    let baseRate = parseFloat(amount);

    // Manual CA signature fee (per package) — base rate already includes it once
    if (signatureRequired && country === 'CA') baseRate += 7.0;

    // Apply rule-of-thumb based on quantity & size
    const adj = computeRuleSurcharge({ productKey, size, quantity });

    // Large items — multiply the single-package base rate by #packages (qty),
    // ignore +$4 rule for large.
    let total;
    if (size === 'large') {
      total = baseRate * adj.packages;            // for large, packages === quantity (max-per-pkg = 1)
      adj.surcharge = 0;
      adj.rule = 'large_multiply_base';
      adj.details = `Large item: base rate × ${adj.packages} package(s).`;
    } else {
      // Small/medium — base rate + $4 per extra package (if any)
      total = baseRate + adj.surcharge;
    }

    total = Math.round(total * 100) / 100;

    res.json({
      rate: total,
      currency,
      meta: {
        negotiated: Boolean(negotiated),
        serviceCode: String(serviceCode),
        baseRate,
        adjustments: adj,     // {packages, surcharge, rule, details, q, max}
        size,
        quantity: adj.q,
      }
    });
  } catch (err) {
    console.error('UPS rate error', err?.response?.data || err.message);
    res.status(502).json({ error: 'UPS rating failed' });
  }
});

// ----- START -----
app.listen(PORT, () => {
  console.log(`shipping-quote-api running on http://localhost:${PORT}`);
});
