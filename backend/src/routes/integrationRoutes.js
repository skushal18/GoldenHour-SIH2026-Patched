'use strict';
/* ============================================================================
   Hospital-system integrations: automatic bed counts over FHIR R4 or HL7 v2.
   Authenticated by an integration key (admin console → Network capacity →
   Automatic bed counts), never by a desk login. See integrationService.
   ========================================================================== */
const express = require('express');
const router = express.Router();
const integration = require('../services/integrationService');
const capacity = require('../services/capacityService');
const audit = require('../services/auditService');
const { createRateLimiter } = require('../middleware/protect');

const limiter = createRateLimiter({ windowMs: 60_000, max: 120, name: 'integrations' });
const fhirBody = express.json({ limit: '2mb', type: ['application/json', 'application/fhir+json'] });
const hl7Body = express.text({ limit: '512kb', type: ['text/*', 'application/hl7-v2', 'x-application/hl7-v2+er7', 'application/edi-hl7'] });

function keyed(req, res, next) {
  const k = integration.verify(req);
  if (!k) return res.status(401).json({ success: false, reason: 'BAD_KEY', message: 'Send the integration key as "Authorization: Bearer ghk_…".' });
  req.integration = k;
  next();
}
function apply(k, patch, source, summary) {
  const c = capacity.upsert(k.hospital_id, patch, { source, label: k.label });
  if (c.error) return { error: c.message };
  const result = { at: new Date().toISOString(), source, ok: true, applied: patch, summary };
  integration.touch(k, result);
  audit.record('CAPACITY', 'CAPACITY_CHANGED', { hospital_id: k.hospital_id, after: c, source, integration: k.id }, { kind: 'integration', hospital_id: k.hospital_id });
  return { capacity: c };
}

router.post('/fhir', limiter, keyed, fhirBody, (req, res) => {
  const k = req.integration;
  const parsed = integration.fromFhir(req.body);
  if (parsed.error) {
    integration.touch(k, { at: new Date().toISOString(), source: 'fhir', ok: false, error: parsed.error });
    return res.status(422).json({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'processing', diagnostics: parsed.error }] });
  }
  const done = apply(k, parsed.patch, 'fhir', parsed.summary);
  if (done.error) return res.status(422).json({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'value', diagnostics: done.error }] });
  res.json({ resourceType: 'OperationOutcome', issue: [{ severity: 'information', code: 'informational',
    diagnostics: 'Capacity updated: ' + Object.keys(parsed.patch).map(f => f + '=' + parsed.patch[f]).join(', ') }], capacity: done.capacity });
});

router.post('/hl7', limiter, keyed, hl7Body, (req, res) => {
  const k = req.integration;
  const text = typeof req.body === 'string' ? req.body : '';
  const r = integration.fromHl7(k.hospital_id, text);
  res.type('application/hl7-v2');
  if (r.error) {
    integration.touch(k, { at: new Date().toISOString(), source: 'hl7', ok: false, error: r.error });
    return res.status(r.message ? 200 : 400).send(integration.ack(r.message, 'AE', r.error));
  }
  const done = apply(k, r.patch, 'hl7', r.summary);
  if (done.error) return res.status(200).send(integration.ack(r.message, 'AE', done.error));
  res.send(integration.ack(r.message, 'AA', 'Free resus beds: ' + r.patch.resus_bays_available));
});

module.exports = router;
