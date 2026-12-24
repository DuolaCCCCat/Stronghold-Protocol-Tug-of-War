// Backwards-compatible entry point for existing shortcuts.
import { main } from '../scripts/launch.mjs';

await main(process.argv.slice(2));
