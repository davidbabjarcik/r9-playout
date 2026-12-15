import { existsSync } from 'node:fs';
import path from 'node:path';
import { SimAudio } from '../audio-host/sim';
import { Engine } from '../engine';

/** Engine bez Electronu a bez zvuku: na vývoj UI a na testy. */
const dataDir = path.resolve(process.env.R9_DATA ?? path.join(__dirname, '../../../data'));
const webRoot = path.resolve(__dirname, '../../web/dist');
const engine = new Engine({
  dataDir,
  port: Number(process.env.R9_PORT ?? 8650),
  webRoot: existsSync(webRoot) ? webRoot : null,
  bridge: new SimAudio(),
});
engine.start().then(() => console.log(`R9 Playout (simulácia zvuku) beží na http://localhost:${engine.port}, dáta: ${dataDir}`));
process.on('SIGINT', () => { engine.stop(); process.exit(0); });
