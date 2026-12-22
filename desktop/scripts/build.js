/* ============================================================================
   Builds one Windows setup program into out/:  node scripts/build.js desk|admin
   Runs on Windows, or on Linux with Wine.

   Unsigned unless a code-signing certificate is given in the usual
   electron-builder way (CSC_LINK, CSC_KEY_PASSWORD).
   ========================================================================== */
'use strict';
const path = require('path');
const { build, Platform, Arch } = require('electron-builder');
const bundle = require('./bundle');
const P = require('../products')[process.argv[2]];
if (!P) { console.error('Which program? desk or admin'); process.exit(1); }

const ROOT = path.join(__dirname, '..');
const art = f => path.join(ROOT, 'art', P.product + f);
const app = bundle(P.product);

build({
  projectDir: ROOT,
  targets: Platform.WINDOWS.createTarget(process.argv.includes('--dir') ? 'dir' : 'nsis', Arch.x64),
  publish: 'never',
  config: {
    appId: P.appId, productName: P.productName, copyright: 'GoldenHour',
    electronVersion: require('../package.json').devDependencies.electron,
    directories: { app, output: path.join(ROOT, 'out', P.product), buildResources: path.join(ROOT, 'installer') },
    files: ['**/*'], asar: true, npmRebuild: false, compression: process.argv.includes('--fast') ? 'store' : 'maximum',   // --fast: big files, quick to try
    electronLanguages: ['en-US', 'en-GB', 'hi', 'kn', 'ta', 'te', 'mr'],
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true },
    win: { icon: art('.ico'), requestedExecutionLevel: 'asInvoker', legalTrademarks: 'GoldenHour' },
    nsis: {
      oneClick: false, perMachine: false, allowElevation: true, selectPerMachineByDefault: false,
      allowToChangeInstallationDirectory: true, createDesktopShortcut: false, createStartMenuShortcut: false,
      runAfterFinish: true, include: path.join(ROOT, 'installer', P.product + '.nsh'),
      installerIcon: art('.ico'), uninstallerIcon: art('.ico'), installerSidebar: art('-side.bmp'), uninstallerSidebar: art('-side.bmp'), installerHeader: art('-head.bmp'),
      artifactName: P.setupName, uninstallDisplayName: P.productName, differentialPackage: false,
    },
  },
}).then(files => console.log(files.join('\n')), e => { console.error(e); process.exit(1); });
