/* The Geolocation plugin, registered directly.

   @capacitor/geolocation 9's own entry also defines a <location-button>
   element and its native view bridge (about 12,000 lines) that GoldenHour
   never uses. Registering the plugin here keeps the same native plugin and
   web fallback without shipping that code in every app load. */
import { registerPlugin } from '@capacitor/core';

export const Geolocation = registerPlugin('Geolocation', {
  web: () => import('@capacitor/geolocation/dist/esm/web.js').then((m) => new m.GeolocationWeb()),
});
