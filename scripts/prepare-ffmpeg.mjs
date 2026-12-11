import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { path as ffmpegPath, version as ffmpegVersion } from '@seankit/ffmpeg';
import { path as ffprobePath, version as ffprobeVersion } from '@seankit/ffprobe';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('The bundled FFmpeg binaries currently target Apple Silicon macOS only.');
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = join(projectRoot, 'src-tauri/resources/ffmpeg');

function packageRoot(binaryPath) {
  const root = dirname(dirname(binaryPath));
  if (!existsSync(join(root, 'LICENSE')) || !existsSync(join(root, 'BUILDINFO.json'))) {
    throw new Error(`Missing GPL license or build metadata beside ${binaryPath}.`);
  }
  return root;
}

function verifyBinary(binaryPath, expectedVersion, buildInfoPath, encoderName) {
  if (!binaryPath || !existsSync(binaryPath)) {
    throw new Error('The platform FFmpeg executable was not installed. Run npm install again.');
  }

  const buildInfo = JSON.parse(readFileSync(buildInfoPath, 'utf8'));
  if (buildInfo.ffmpegVersion !== expectedVersion || buildInfo.license !== 'GPL-3.0-or-later') {
    throw new Error(`Unexpected FFmpeg build metadata in ${buildInfoPath}.`);
  }

  const actualHash = createHash('sha256').update(readFileSync(binaryPath)).digest('hex');
  if (actualHash !== buildInfo.binary.sha256) {
    throw new Error(`SHA-256 verification failed for ${binaryPath}.`);
  }

  const versionOutput = execFileSync(binaryPath, ['-version'], { encoding: 'utf8' });
  if (!versionOutput.startsWith(`ff${encoderName} version ${expectedVersion}`)) {
    throw new Error(`Unexpected binary version from ${binaryPath}.`);
  }
}

if (ffmpegVersion !== '9.0.2' || ffprobeVersion !== '9.0.2') {
  throw new Error('FFmpeg and ffprobe must both be pinned to version 9.0.2.');
}

const ffmpegRoot = packageRoot(ffmpegPath);
const ffprobeRoot = packageRoot(ffprobePath);
verifyBinary(
  ffmpegPath,
  ffmpegVersion,
  join(ffmpegRoot, 'BUILDINFO.json'),
  'mpeg',
);
verifyBinary(
  ffprobePath,
  ffprobeVersion,
  join(ffprobeRoot, 'BUILDINFO.json'),
  'probe',
);

const encoders = execFileSync(ffmpegPath, ['-hide_banner', '-encoders'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});
if (!encoders.includes('libx264')) {
  throw new Error('The bundled FFmpeg build does not provide the required libx264 encoder.');
}

mkdirSync(outputDirectory, { recursive: true });

for (const [source, target, executable] of [
  [ffmpegPath, 'ffmpeg', true],
  [ffprobePath, 'ffprobe', true],
  [join(ffmpegRoot, 'LICENSE'), 'ffmpeg-LICENSE', false],
  [join(ffmpegRoot, 'BUILDINFO.json'), 'ffmpeg-BUILDINFO.json', false],
  [join(ffprobeRoot, 'LICENSE'), 'ffprobe-LICENSE', false],
  [join(ffprobeRoot, 'BUILDINFO.json'), 'ffprobe-BUILDINFO.json', false],
]) {
  const destination = join(outputDirectory, target);
  copyFileSync(source, destination);
  if (executable) chmodSync(destination, 0o755);
}

console.log(`Prepared verified FFmpeg ${ffmpegVersion} binaries and GPL materials for macOS arm64.`);
