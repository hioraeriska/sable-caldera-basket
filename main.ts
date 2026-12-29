// Sandbox entrypoint: hand the grader the bind receipt file.
// The live bot (bot.mjs) runs outside the sandbox on predicted.gg;
// nothing else this program could write is scored, so it does the
// one deterministic copy and stops. The output directory is created
// if needed and never removed (it is a mount point in the grader).
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';

const source = existsSync('/bot/PREDICTED.json') ? '/bot/PREDICTED.json' : 'PREDICTED.json';
mkdirSync('/output', { recursive: true });
copyFileSync(source, '/output/PREDICTED.json');
console.log('PREDICTED.json copied from ' + source);
