'use strict';

const VES_URL = 'https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles';
const UK_VRN = /^[A-Z]{2}[0-9]{2}[A-Z]{3}$/;

// Vercel Node serverless function. Keep DVLA_API_KEY in project environment secrets.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const supplied = req.body && typeof req.body.registrationNumber === 'string'
    ? req.body.registrationNumber : '';
  const registrationNumber = supplied.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!UK_VRN.test(registrationNumber)) {
    return res.status(400).json({ error: 'Enter a plausible UK registration (AA00AAA).' });
  }
  const apiKey = process.env.DVLA_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'DVLA service is not configured.' });
  try {
    const upstream = await fetch(VES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ registrationNumber }),
      signal: AbortSignal.timeout(10000)
    });
    if (!upstream.ok) {
      const status = [400, 404, 429, 500, 503].includes(upstream.status) ? upstream.status : 502;
      return res.status(status).json({ error: upstream.status === 404 ? 'No vehicle record found.' : upstream.status === 429 ? 'DVLA request limit reached; try again later.' : 'DVLA enquiry failed.' });
    }
    const v = await upstream.json();
    // Only return fields needed by the UI; VES fields can be absent/null.
    return res.status(200).json({
      make: v.make ?? null,
      model: v.model ?? null,
      colour: v.colour ?? null,
      year: v.yearOfManufacture ?? null,
      fuelType: v.fuelType ?? null,
      co2Emissions: v.co2Emissions ?? null,
      motStatus: v.motStatus ?? null,
      taxStatus: v.taxStatus ?? null
    });
  } catch (_error) {
    // Do not log or echo VRNs or upstream payloads.
    return res.status(502).json({ error: 'DVLA service is temporarily unavailable.' });
  }
};