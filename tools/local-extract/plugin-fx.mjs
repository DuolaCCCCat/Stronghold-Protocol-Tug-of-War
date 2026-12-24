// Include the mobile RB operators before the first unit build.
import { readFileSync } from 'node:fs';
const source = new URL('../../data/rb_operator_overrides.json', import.meta.url);
const { mobileOperators } = JSON.parse(readFileSync(source, 'utf8'));
process.stdout.write(JSON.stringify(mobileOperators.map(unit => unit.charId)));
