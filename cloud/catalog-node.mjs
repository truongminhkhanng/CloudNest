import { readFileSync } from 'node:fs';
export default new WebAssembly.Module(readFileSync(new URL('../windows/cloudnest_catalog.wasm', import.meta.url)));
