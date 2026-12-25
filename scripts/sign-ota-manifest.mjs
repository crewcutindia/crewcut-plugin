#!/usr/bin/env node
// Offline Ed25519 signer for CrewCut CEP client/version.json.
// Reads an existing PEM private key from CREWCUT_OTA_PRIVATE_KEY_FILE (never generates or prints keys).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const keyFile = process.env.CREWCUT_OTA_PRIVATE_KEY_FILE;
if (!keyFile) {
  console.error('Set CREWCUT_OTA_PRIVATE_KEY_FILE to the path of your offline Ed25519 PEM private key.');
  process.exit(1);
}

const clientDir = path.resolve(process.argv[2] || 'client');
const versionPath = path.join(clientDir, 'version.json');
const appJsPath = path.join(clientDir, 'app.js');
const stylesCssPath = path.join(clientDir, 'styles.css');

const sha256Hex = (filePath) =>
  crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

const meta = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
if (typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)) {
  console.error('Invalid version semver in version.json');
  process.exit(1);
}

meta.sha256 = {
  'app.js': sha256Hex(appJsPath),
  'styles.css': sha256Hex(stylesCssPath),
};

const payload = [
  String(meta.version || ''),
  String(meta.minLoaderVersion || ''),
  String(meta.sha256['app.js']).toLowerCase(),
  String(meta.sha256['styles.css']).toLowerCase(),
].join('\n');

const privateKeyPem = fs.readFileSync(keyFile, 'utf8');
meta.signature = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyPem).toString('base64');

fs.writeFileSync(versionPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
console.log(`Signed ${versionPath} for v${meta.version} (sha256 updated, signature written).`);
