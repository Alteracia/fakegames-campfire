import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Keep the generated page portable, including Rapier's WebAssembly module.
export default defineConfig({ plugins: [viteSingleFile()] })
