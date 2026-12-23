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
    /* Where administration answers. The private address (https://gh.….ts.net)
       goes here once the server has joined Tailscale; the program then asks
       for Tailscale when it cannot reach it. */
    server: 'https://d1k7k7ahunvfhc.cloudfront.net',
    publicServer: 'https://d1k7k7ahunvfhc.cloudfront.net',   // waking it, and links given to hospitals
    setupName: 'GoldenHour-Admin-Setup.exe',
    startAtLogin: false,
    background: false,
  },
};
