import { cmdCheck } from './i18n.mjs';

const args = process.argv.slice(2);
await cmdCheck({ _: [], all: true, strict: args.includes('--strict'), unused: args.includes('--unused') });
