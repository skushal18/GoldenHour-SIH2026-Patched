/* The two programs. Everything else in this folder is shared by both. */
'use strict';
module.exports = {
  desk: {
    product: 'desk',
    name: 'goldenhour-er-desk',
    productName: 'GoldenHour ER Desk',
    appId: 'in.goldenhour.erdesk',
    description: 'GoldenHour ER desk: incoming ambulances for this hospital',
    start: '/hospital/',
    server: 'https://d1k7k7ahunvfhc.cloudfront.net',
    setupName: 'GoldenHour-ER-Desk-Setup.exe',
    startAtLogin: true,          // what the installer ticks by default
    background: true,            // closing the window keeps alerts coming
  },
  admin: {
    product: 'admin',
    name: 'goldenhour-admin',
    productName: 'GoldenHour Admin',
    appId: 'in.goldenhour.admin',
    description: 'GoldenHour administration: hospitals, logins and ambulances',
    start: '/admin/',
    server: 'https://d1k7k7ahunvfhc.cloudfront.net',
    setupName: 'GoldenHour-Admin-Setup.exe',
    startAtLogin: false,
    background: false,
  },
};
