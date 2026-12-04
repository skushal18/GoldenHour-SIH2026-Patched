/* ============================================================================
   Amazon Location route steps → the maneuvers the app already draws and words
   (services/routingService.js). Unit level, no network.

   Run:  node tests/routing.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const r = require('../src/services/routingService');
let passed = 0, failed = 0;
function check(name, fn) { try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); } }
const say = (st, road) => r.instruction({ maneuver: r.amazonManeuver(st), name: road });

check('turns keep direction and intensity', () => {
  assert.strictEqual(say({ Type: 'Turn', TurnStepDetails: { SteeringDirection: 'Left', TurnIntensity: 'Typical' } }, '16th Main Road'), 'Turn left onto 16th Main Road');
  assert.strictEqual(say({ Type: 'Turn', TurnStepDetails: { SteeringDirection: 'Right', TurnIntensity: 'Sharp' } }, 'X Road'), 'Turn sharp right onto X Road');
  assert.strictEqual(r.amazonManeuver({ Type: 'Turn', TurnStepDetails: { SteeringDirection: 'Left', TurnIntensity: 'Slight' } }).modifier, 'slight left');
});
check('U-turns, forks, ramps, roundabouts, depart and arrive', () => {
  assert.strictEqual(say({ Type: 'UTurn', UTurnStepDetails: { SteeringDirection: 'Right' } }, 'Ring Road'), 'Make a U-turn onto Ring Road');
  assert.strictEqual(say({ Type: 'Keep', KeepStepDetails: { SteeringDirection: 'Left' } }, 'Sarjapura Main Road'), 'Keep left at the fork onto Sarjapura Main Road');
  assert.ok(/^Take the ramp/.test(say({ Type: 'Ramp', RampStepDetails: { SteeringDirection: 'Right' } }, 'NH 44')));
  assert.strictEqual(say({ Type: 'RoundaboutEnter', RoundaboutEnterStepDetails: { RelativeExit: 2 } }, 'MG Road'), 'At the roundabout, take exit 2 onto MG Road');
  assert.ok(/^Head off on 100 Feet Ring Road$/.test(say({ Type: 'Depart' }, '100 Feet Ring Road')));
  assert.strictEqual(say({ Type: 'Arrive' }, null), 'Arrive at the hospital');
});
check('unknown step types still read sensibly', () => {
  assert.strictEqual(say({ Type: 'SomethingNew' }, 'A Road'), 'Continue onto A Road');
});
console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
