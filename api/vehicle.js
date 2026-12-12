'use strict';

const VES_URL = 'https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles';
const UK_VRN = /^[A-Z]{2}[0-9]{2}[A-Z]{3}$/;
const VEHICLE_FIELDS = [
  'taxStatus', 'taxDueDate', 'motStatus', 'make', 'yearOfManufacture',
  'engineCapacity', 'co2Emissions', 'fuelType', 'markedForExport', 'colour',
  'typeApproval', 'dateOfLastV5CIssued', 'motExpiryDate', 'wheelplan',
  'monthOfFirstRegistration'
];

function sendJson(res, status, body) {
  return res.status(status).json(body);
}

// Vercel Node serverless function. Configure DVLA_API_KEY as a Vercel secret.
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Max-Age', '86400');
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } });
  }

  const supplied = req.body && typeof req.body.registrationNumber === 'string'
    ? req.body.registrationNumber : '';
  const normalizedReg = supplied.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!UK_VRN.test(normalizedReg)) {
    return sendJson(res, 400, { error: { code: 'INVALID_REGISTRATION', message: 'Enter a plausible UK registration (AA00AAA).' } });
  }

  const apiKey = process.env.DVLA_API_KEY;
  if (!apiKey) {
    return sendJson(res, 503, { error: { code: 'DVLA_NOT_CONFIGURED', message: 'DVLA_API_KEY environment variable is not configured on Vercel.' } });
  }

  try {
    const upstream = await fetch(VES_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ registrationNumber: normalizedReg }),
      signal: AbortSignal.timeout(10000)
    });

    if (!upstream.ok) {
      const errors = {
        400: ['DVLA_BAD_REQUEST', 'DVLA rejected the registration request.'],
        404: ['VEHICLE_NOT_FOUND', 'No DVLA vehicle record was found.'],
        429: ['DVLA_RATE_LIMIT', 'DVLA request limit reached; try again later.'],
        500: ['DVLA_UNAVAILABLE', 'DVLA vehicle enquiry service is unavailable.'],
        503: ['DVLA_UNAVAILABLE', 'DVLA vehicle enquiry service is temporarily unavailable.']
      };
      const [code, message] = errors[upstream.status] || ['DVLA_UPSTREAM_ERROR', 'DVLA vehicle enquiry failed.'];
      const status = [400, 404, 429, 500, 503].includes(upstream.status) ? upstream.status : 502;
      return sendJson(res, status, { error: { code, message }, upstreamStatus: upstream.status });
    }

    let vehicle;
    try {
      vehicle = await upstream.json();
    } catch (_error) {
      return sendJson(res, 502, { error: { code: 'INVALID_DVLA_RESPONSE', message: 'DVLA returned an unreadable response.' } });
    }
    const data = {};
    for (const field of VEHICLE_FIELDS) data[field] = vehicle[field] ?? null;
    return sendJson(res, 200, { data, source: 'DVLA_VES' });
  } catch (_error) {
    // Do not log or echo VRNs, credentials, or upstream payloads.
    return sendJson(res, 502, { error: { code: 'DVLA_CONNECTION_ERROR', message: 'Could not reach the DVLA vehicle enquiry service.' } });
  }
};